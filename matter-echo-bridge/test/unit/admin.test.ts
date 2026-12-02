import assert from "node:assert/strict";
import { mkdtemp, rm, stat } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, before, describe, it } from "node:test";
import { AdminClient } from "../../src/admin/AdminClient.js";
import { AdminServer } from "../../src/admin/AdminServer.js";
import { BridgeApp } from "../../src/app/BridgeApp.js";
import { adminSocketPath, buildConfig } from "../../src/core/Config.js";
import { BridgeError } from "../../src/core/errors.js";
import { createLog } from "../../src/core/log.js";
import "../helpers/quiet.js";

const failsWith = (code: string) => (error: unknown) => error instanceof BridgeError && error.code === code;

describe("admin interface", () => {
    let dataDir: string;
    let app: BridgeApp;
    let server: AdminServer;
    let client: AdminClient;
    let socketPath: string;

    before(async () => {
        dataDir = await mkdtemp(join(tmpdir(), "meb-admin-"));
        const config = buildConfig({
            dataDir,
            controller: { enabled: false },
            matterBridge: { enabled: false },
            virtualDevices: [
                { id: "a", name: "Lampada" },
                { id: "b", name: "Ventilatore" },
            ],
        });
        app = new BridgeApp({ config });
        await app.start();
        socketPath = adminSocketPath(config);
        server = new AdminServer(app, socketPath, createLog("Admin"));
        await server.start();
        client = new AdminClient(socketPath);
    });

    after(async () => {
        await server.stop();
        await app.stop();
        await rm(dataDir, { recursive: true, force: true });
    });

    it("is reachable only through an owner-only socket", async () => {
        assert.equal((await stat(socketPath)).mode & 0o777, 0o600);
        assert.equal((await stat(dataDir)).mode & 0o777, 0o700);
    });

    it("reports status and devices", async () => {
        const status = await client.get<{ version: string; devices: Array<{ name: string; on: boolean | null }> }>("/v1/status");
        assert.match(status.version, /^\d+\.\d+\.\d+$/);
        assert.deepEqual(status.devices.map(device => device.name).sort(), ["Lampada", "Ventilatore"]);
        assert.equal((await client.get<unknown[]>("/v1/devices")).length, 2);
    });

    it("switches, toggles, renames and hides devices addressed by name", async () => {
        assert.deepEqual(await client.post("/v1/devices/Lampada/state", { on: true }), { on: true });
        assert.equal(app.core.resolve("Lampada").state.on, true);
        assert.deepEqual(await client.post("/v1/devices/lampada/state", { toggle: true }), { on: false });

        const renamed = await client.patch<{ name: string }>("/v1/devices/Ventilatore", { name: "Ventilatore camera" });
        assert.equal(renamed.name, "Ventilatore camera");
        const hidden = await client.patch<{ exposure: string[] }>(`/v1/devices/${encodeURIComponent("Ventilatore camera")}`, { exposure: [] });
        assert.deepEqual(hidden.exposure, []);
    });

    it("answers mistakes with a specific error", async () => {
        await assert.rejects(client.post("/v1/devices/Frigorifero/state", { on: true }), failsWith("device-not-found"));
        await assert.rejects(client.post("/v1/devices/Lampada/state", { on: "yes" }), failsWith("bad-request"));
        await assert.rejects(client.patch("/v1/devices/Lampada", { name: "Ventilatore camera" }), failsWith("conflict"));
        await assert.rejects(client.patch("/v1/devices/Lampada", { exposure: ["zigbee"] }), failsWith("bad-request"));
        await assert.rejects(client.get("/v1/nothing"), failsWith("bad-request"));
        await assert.rejects(client.get("/v2/status"), failsWith("bad-request"));
        await assert.rejects(client.get("/v1/bridge/pairing"), failsWith("source-unavailable"));
        await assert.rejects(client.post("/v1/matter/pair", { pairingCode: "12345678901" }), failsWith("source-unavailable"));
    });

    it("lists recorded events", async () => {
        const events = await client.get<Array<{ type: string }>>("/v1/events?limit=100");
        assert.ok(events.some(event => event.type === "startup"));
    });

    it("refuses to start a second server on the same socket", async () => {
        const second = new AdminServer(app, socketPath, createLog("Admin"));
        await assert.rejects(second.start(), failsWith("conflict"));
        assert.equal((await client.get<{ running: boolean }>("/v1/status")).running, true, "the first server is unharmed");
    });

    it("tells the user when no bridge is running", async () => {
        await assert.rejects(new AdminClient(join(dataDir, "missing.sock")).get("/v1/status"), failsWith("source-unavailable"));
    });
});
