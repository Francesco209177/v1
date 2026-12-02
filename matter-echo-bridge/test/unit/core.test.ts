import assert from "node:assert/strict";
import { mkdtemp, readFile, rm, stat, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, it } from "node:test";
import { BridgeCore } from "../../src/core/BridgeCore.js";
import { buildConfig, configWarnings, DEFAULT_CONFIG } from "../../src/core/Config.js";
import { DeviceRegistry, sanitizeName } from "../../src/core/DeviceRegistry.js";
import { EventLog } from "../../src/core/EventLog.js";
import { BridgeError } from "../../src/core/errors.js";
import type { Log } from "../../src/core/log.js";
import type { SourceDevice } from "../../src/core/types.js";
import type { DeviceSource, SourceSink } from "../../src/southbound/DeviceSource.js";

const silent: Log = { debug() {}, info() {}, warn() {}, error() {} };

const plug = (sourceKey: string, hardwareKey?: string, name = "Presa"): SourceDevice => ({
    sourceKey,
    hardwareKey,
    suggestedName: name,
    kind: "plug",
    info: { vendorName: "V", productName: "P" },
});

/** A source whose devices answer, hang or fail as the test dictates. */
class FakeSource implements DeviceSource {
    readonly kind = "fake";
    sink!: SourceSink;
    mode: "ok" | "hang" | "fail" = "ok";
    calls: Array<{ key: string; on: boolean }> = [];
    aborted = 0;
    forgotten: string[] = [];

    async start(sink: SourceSink) {
        this.sink = sink;
    }
    async stop() {}
    async setOnOff(key: string, on: boolean, signal?: AbortSignal) {
        this.calls.push({ key, on });
        if (this.mode === "fail") {
            throw new Error("device said no");
        }
        if (this.mode === "hang") {
            await new Promise<void>((_resolve, reject) => {
                signal?.addEventListener("abort", () => {
                    this.aborted++;
                    reject(new Error("aborted"));
                });
            });
        }
        this.sink.deviceState(key, { on });
    }
    async forget(key: string) {
        this.forgotten.push(key);
        this.sink.deviceGone(key, { forget: true });
    }
    status() {
        return {};
    }
}

async function setup(file?: string) {
    const registry = await DeviceRegistry.load(file, silent);
    const eventLog = new EventLog({ log: silent });
    const core = new BridgeCore({
        registry,
        eventLog,
        log: silent,
        defaultExposure: ["matter"],
        commandTimeoutMs: 150,
        unreachableCommandTimeoutMs: 60,
    });
    const source = new FakeSource();
    await source.start(core.addSource(source));
    return { registry, eventLog, core, source };
}

describe("device registry", () => {
    it("persists devices and gives them back with the same identity", async () => {
        const dir = await mkdtemp(join(tmpdir(), "meb-reg-"));
        const file = join(dir, "devices.json");
        try {
            const first = await DeviceRegistry.load(file, silent);
            const a = first.create("fake", plug("k1", "hw1", "Lampada"), ["matter"]);
            const b = first.create("fake", plug("k2", "hw2", "Lampada"), ["matter"]);
            assert.equal(a.name, "Lampada");
            assert.equal(b.name, "Lampada 2", "names are made unique");
            assert.notEqual(a.slot, b.slot);
            await first.flush();
            assert.equal((await stat(file)).mode & 0o777, 0o600, "the registry is readable by its owner only");

            const second = await DeviceRegistry.load(file, silent);
            assert.deepEqual(second.get(a.id), a);
            second.remove(b.id);
            const c = second.create("fake", plug("k3"), ["matter"]);
            assert.ok(c.slot > b.slot, "a slot is never reused, even after its device is removed");
        } finally {
            await rm(dir, { recursive: true, force: true });
        }
    });

    it("refuses to start from a damaged file instead of silently forgetting every device", async () => {
        const dir = await mkdtemp(join(tmpdir(), "meb-reg-"));
        const file = join(dir, "devices.json");
        try {
            await writeFile(file, "{ this is not json");
            await assert.rejects(DeviceRegistry.load(file, silent), (error: unknown) => error instanceof BridgeError && error.code === "config-invalid");
            assert.equal(await readFile(file, "utf8"), "{ this is not json", "the damaged file is left for the user to inspect");
        } finally {
            await rm(dir, { recursive: true, force: true });
        }
    });

    it("resolves devices by id, name and unique id prefix", async () => {
        const registry = await DeviceRegistry.load(undefined, silent);
        const a = registry.create("fake", plug("k1", undefined, "Lampada salotto"), []);
        registry.create("fake", plug("k2", undefined, "Ventilatore"), []);
        assert.equal(registry.resolve(a.id)?.id, a.id);
        assert.equal(registry.resolve("lampada SALOTTO")?.id, a.id);
        assert.equal(registry.resolve(a.id.slice(0, 5))?.id, a.id);
        assert.equal(registry.resolve("Frigorifero"), undefined);
        assert.throws(() => registry.rename(a.id, "ventilatore"), /already named/);
        assert.throws(() => registry.rename(a.id, "   "), /must not be empty/);
    });

    it("cleans up names", () => {
        assert.equal(sanitizeName("  Presa\tdel\n salotto  "), "Presa del salotto");
        assert.equal(sanitizeName("x".repeat(50)).length, 32);
    });
});

describe("bridge core", () => {
    it("announces devices, state changes and removals", async () => {
        const { core, source } = await setup();
        const seen: string[] = [];
        core.events.on("deviceAdded", device => seen.push(`added:${device.record.name}`));
        core.events.on("deviceUpdated", (device, change) => seen.push(`updated:${device.record.name}:${Object.keys(change).join("+")}`));
        core.events.on("deviceRemoved", device => seen.push(`removed:${device.record.name}`));

        source.sink.deviceAvailable(plug("k1", "hw1", "Lampada"), { on: false, reachable: true });
        source.sink.deviceState("k1", { on: true });
        source.sink.deviceState("k1", { on: true });
        source.sink.deviceState("k1", { reachable: false });
        await core.forget(core.resolve("Lampada").record.id, { force: false });

        assert.deepEqual(seen, ["added:Lampada", "updated:Lampada:on", "updated:Lampada:reachable", "removed:Lampada"]);
        assert.deepEqual(source.forgotten, ["k1"]);
        assert.equal(core.devices().length, 0);
    });

    it("routes a command, waits for the confirmation and records metrics", async () => {
        const { core, source } = await setup();
        source.sink.deviceAvailable(plug("k1"), { on: false, reachable: true });
        const id = core.resolve("Presa").record.id;
        await core.setOnOff(id, true, "test");
        assert.deepEqual(source.calls, [{ key: "k1", on: true }]);
        assert.equal(core.device(id)?.state.on, true);
        assert.equal(await core.toggle(id, "test"), false);
        assert.equal(core.metrics.ok, 2);
    });

    it("times out, withdraws the command and marks the device unreachable", async () => {
        const { core, source, eventLog } = await setup();
        source.sink.deviceAvailable(plug("k1"), { on: false, reachable: true });
        const id = core.resolve("Presa").record.id;
        source.mode = "hang";

        const startedAt = Date.now();
        await assert.rejects(core.setOnOff(id, true, "test"), (error: unknown) => error instanceof BridgeError && error.code === "command-timeout");
        assert.ok(Date.now() - startedAt < 400);
        assert.equal(source.aborted, 1, "the pending command was withdrawn at the source");
        assert.equal(core.device(id)?.state.reachable, false);
        assert.equal(core.device(id)?.state.on, false, "the state was not changed");

        const second = Date.now();
        await assert.rejects(core.setOnOff(id, true, "test"), (error: unknown) => error instanceof BridgeError && error.code === "device-unreachable");
        assert.ok(Date.now() - second < 150, "an unreachable device fails fast");
        assert.equal(eventLog.recent({ level: "error" }).filter(event => event.type === "command-failed").length, 2);

        // A sign of life from the source makes it usable again.
        source.mode = "ok";
        source.sink.deviceState("k1", { reachable: true });
        await core.setOnOff(id, true, "test");
        assert.equal(core.device(id)?.state.on, true);
    });

    it("keeps a device reachable when it answers with an error", async () => {
        const { core, source } = await setup();
        source.sink.deviceAvailable(plug("k1"), { on: false, reachable: true });
        const id = core.resolve("Presa").record.id;
        source.mode = "fail";
        await assert.rejects(core.setOnOff(id, true, "test"), (error: unknown) => error instanceof BridgeError && error.code === "command-failed");
        assert.equal(core.device(id)?.state.reachable, true);
        assert.match(core.device(id)?.state.lastError ?? "", /device said no/);
    });

    it("runs commands for one device in order and refuses a flood", async () => {
        const { core, source } = await setup();
        source.sink.deviceAvailable(plug("k1"), { on: false, reachable: true });
        const id = core.resolve("Presa").record.id;
        await Promise.all([core.setOnOff(id, true, "test"), core.setOnOff(id, false, "test"), core.setOnOff(id, true, "test")]);
        assert.deepEqual(source.calls.map(call => call.on), [true, false, true]);

        source.mode = "hang";
        const flood = Array.from({ length: 8 }, () => core.setOnOff(id, false, "test").then(() => "ok", (error: BridgeError) => error.message));
        const results = await Promise.all(flood);
        assert.ok(results.some(result => /Too many commands/.test(result)));
    });

    it("recognises a unit that was reset and paired again, but not a second unit with the same identity", async () => {
        const { core, source } = await setup();
        source.sink.deviceAvailable(plug("node1/1", "serial:abc", "Lampada"), { on: false, reachable: true });
        const id = core.resolve("Lampada").record.id;

        // While the first unit still answers, an identical hardware key is a different unit.
        source.sink.deviceAvailable(plug("node2/1", "serial:abc", "Altra"), { on: false, reachable: true });
        assert.equal(core.devices().length, 2);
        const otherId = core.resolve("Altra").record.id;

        // The first unit goes silent and then shows up under a new key: same device.
        source.sink.deviceState("node1/1", { reachable: false });
        source.sink.deviceAvailable(plug("node3/1", "serial:abc", "Ignored"), { on: true, reachable: true });
        assert.equal(core.devices().length, 2, "no third device");
        assert.equal(core.device(id)?.record.sourceKey, "node3/1");
        assert.equal(core.device(id)?.record.name, "Lampada", "the user's name is kept");
        assert.equal(core.device(id)?.state.reachable, true);
        assert.equal(core.device(otherId)?.record.sourceKey, "node2/1");
        await new Promise(resolve => setTimeout(resolve, 10));
        assert.deepEqual(source.forgotten, ["node1/1"], "the stale pairing is cleaned up at the source");
    });

    it("does not hand a device's record to another unit just because one command went unanswered", async () => {
        const { core, source } = await setup();
        source.sink.deviceAvailable(plug("node1/1", "serial:abc", "Lampada"), { on: false, reachable: true });
        const id = core.resolve("Lampada").record.id;
        source.mode = "hang";
        await assert.rejects(core.setOnOff(id, true, "test"));
        assert.equal(core.device(id)?.state.reachable, false, "the core marked it unreachable on its own");

        // Its source never said it was gone, so a unit with the same identity is a different unit.
        source.sink.deviceAvailable(plug("node2/1", "serial:abc", "Altra"), { on: false, reachable: true });
        assert.equal(core.devices().length, 2);
        assert.equal(core.device(id)?.record.sourceKey, "node1/1");
        await new Promise(resolve => setTimeout(resolve, 10));
        assert.deepEqual(source.forgotten, [], "the first unit's pairing is untouched");
    });

    it("shows known devices as unreachable until their source reports them", async () => {
        const dir = await mkdtemp(join(tmpdir(), "meb-core-"));
        const file = join(dir, "devices.json");
        try {
            const first = await setup(file);
            first.source.sink.deviceAvailable(plug("k1", "hw1", "Lampada"), { on: true, reachable: true });
            await first.registry.flush();

            const second = await setup(file);
            const device = second.core.resolve("Lampada");
            assert.equal(device.state.reachable, false);
            assert.equal(second.core.isAttached(device.record.id), false);
            await assert.rejects(second.core.setOnOff(device.record.id, true, "test"), (error: unknown) => error instanceof BridgeError && error.code === "device-unreachable");
            second.source.sink.deviceAvailable(plug("k1", "hw1", "Lampada"), { on: true, reachable: true });
            assert.equal(second.core.devices().length, 1);
            assert.equal(second.core.resolve("Lampada").state.reachable, true);
        } finally {
            await rm(dir, { recursive: true, force: true });
        }
    });
});

describe("event log", () => {
    it("keeps a bounded history, filters it and rotates its file", async () => {
        const dir = await mkdtemp(join(tmpdir(), "meb-evt-"));
        const file = join(dir, "events.jsonl");
        try {
            const log = new EventLog({ file, capacity: 5, maxFileBytes: 1024, log: silent });
            for (let i = 0; i < 40; i++) {
                log.record({ level: i % 2 === 0 ? "info" : "error", type: "test", message: `event ${i} ${"x".repeat(40)}` });
            }
            await log.flush();
            assert.equal(log.recent().length, 5);
            assert.ok(log.recent({ level: "error" }).every(event => event.level === "error"));
            assert.equal(log.counts.error, 20);
            assert.ok((await stat(file)).size <= 1024);
            assert.ok((await stat(`${file}.1`)).size > 0, "the previous file is kept once");
            const lines = (await readFile(file, "utf8")).trim().split("\n");
            assert.doesNotThrow(() => lines.map(line => JSON.parse(line)));
        } finally {
            await rm(dir, { recursive: true, force: true });
        }
    });
});

describe("configuration", () => {
    it("overlays a file on the defaults", () => {
        const config = buildConfig({ controller: { port: 6000 }, virtualDevices: [{ id: "a", name: "A" }] });
        assert.equal(config.controller.port, 6000);
        assert.equal(config.controller.fabricLabel, DEFAULT_CONFIG.controller.fabricLabel);
        assert.equal(config.matterBridge.port, 5540);
        assert.equal(config.wemo.enabled, false, "the unauthenticated fallback is off unless asked for");
    });

    it("reports every problem at once, including unknown settings", () => {
        assert.throws(
            () =>
                buildConfig({
                    controler: {},
                    controller: { port: 5540 },
                    matterBridge: { vendorId: 0x1217, name: "" },
                    wemo: { allowedClients: ["not-an-ip"] },
                    devices: { defaultExposure: ["hue"] },
                }),
            (error: unknown) => {
                assert.ok(error instanceof BridgeError);
                for (const expected of ["controler: unknown setting", "controller.port and matterBridge.port must differ", "matterBridge.vendorId", "matterBridge.name", "wemo.allowedClients[0]", "devices.defaultExposure[0]"]) {
                    assert.ok(error.message.includes(expected), `mentions ${expected}`);
                }
                return true;
            },
        );
    });

    it("warns about settings Alexa will not work with", () => {
        const warnings = configWarnings(buildConfig({ matterBridge: { port: 5545 }, wemo: { enabled: true }, devices: { defaultExposure: ["matter", "wemo"] } }));
        assert.ok(warnings.some(warning => warning.includes("5540")));
        assert.ok(warnings.some(warning => warning.includes("twice")));
        assert.ok(warnings.some(warning => warning.includes("allowedClients")));
    });
});
