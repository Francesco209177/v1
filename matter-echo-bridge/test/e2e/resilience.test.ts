import assert from "node:assert/strict";
import { after, before, describe, it } from "node:test";
import { BridgeError } from "../../src/core/errors.js";
import { waitFor } from "../../src/sim/MatterTestController.js";
import { Lab } from "../helpers/lab.js";

describe("restart of the bridge", () => {
    let lab: Lab;
    let idsBefore: string[];
    let endpointsBefore: Array<{ label: string; endpoint: number }>;

    before(async () => {
        lab = await Lab.create();
        await lab.addPlug("p1");
        await lab.addPlug("p2");
        await lab.startBridge();
        await lab.pair("p1", "Lampada");
        await lab.pair("p2", "Ventilatore");
        const alexa = await lab.pairAlexa();
        await waitFor(() => alexa.devices().length === 2, "both bridged devices");
        await alexa.setOnOff("Lampada", true);
        idsBefore = lab.app!.core.devices().map(device => device.record.id).sort();
        endpointsBefore = alexa.devices().map(({ label, endpoint }) => ({ label, endpoint }));
    });

    after(async () => {
        await lab.dispose();
    });

    it("keeps device identities, names and endpoint numbers", async () => {
        await lab.stopBridge();
        // The plug is switched by hand while the bridge is down.
        await lab.plug("p2").pressButton();
        const app = await lab.startBridge();

        const devices = app.core.devices();
        assert.deepEqual(devices.map(device => device.record.id).sort(), idsBefore, "no device was duplicated or lost");
        assert.deepEqual(devices.map(device => device.record.name).sort(), ["Lampada", "Ventilatore"]);

        const alexa = lab.alexa!;
        await waitFor(() => alexa.connected, "the controller to reconnect to the restarted bridge", 30_000);
        await waitFor(() => alexa.devices().every(view => view.reachable), "all bridged devices reachable again", 30_000);
        assert.deepEqual(
            alexa.devices().map(({ label, endpoint }) => ({ label, endpoint })),
            endpointsBefore,
            "the controller still sees the same endpoints",
        );
        assert.equal(app.matterBridge!.fabrics().length, 1, "the pairing with the controller survived");
    });

    it("picks up the state that changed while it was down", async () => {
        const alexa = lab.alexa!;
        await waitFor(() => lab.app!.core.resolve("Ventilatore").state.on === true, "the bridge to learn the new state");
        await waitFor(() => alexa.device("Ventilatore")?.on === true, "the controller to learn the new state", 30_000);
        assert.equal(alexa.device("Lampada")?.on, true, "the state from before the restart is still there");
    });

    it("keeps working after the restart", async () => {
        const alexa = lab.alexa!;
        await alexa.setOnOff("Lampada", false);
        assert.equal(lab.plug("p1").isOn(), false);
        await alexa.setOnOff("Ventilatore", false);
        assert.equal(lab.plug("p2").isOn(), false);
    });

    it("survives a restart of the controller as well", async () => {
        await lab.stopAlexa();
        const alexa = await lab.startAlexa();
        assert.equal(alexa.paired, true);
        await waitFor(() => alexa.connected, "the restarted controller to reconnect", 30_000);
        await waitFor(() => alexa.devices().length === 2, "the bridged devices");
        await alexa.setOnOff("Lampada", true);
        assert.equal(lab.plug("p1").isOn(), true);
    });
});

describe("temporary loss of a plug", () => {
    let lab: Lab;

    before(async () => {
        lab = await Lab.create();
        await lab.addPlug("p1");
        await lab.addPlug("p2");
        await lab.startBridge();
        await lab.pair("p1", "Lampada");
        await lab.pair("p2", "Ventilatore");
        const alexa = await lab.pairAlexa();
        await waitFor(() => alexa.devices().length === 2, "both bridged devices");
    });

    after(async () => {
        await lab.dispose();
    });

    it("answers the first command to a vanished plug with a failure and marks it unreachable", async () => {
        const alexa = lab.alexa!;
        // The plug drops off the network without a word, as when its Wi-Fi fails.
        lab.net.setIsolated("plug-p1", true);

        const startedAt = Date.now();
        await assert.rejects(alexa.setOnOff("Lampada", true), "the controller gets a failure status");
        const elapsed = Date.now() - startedAt;
        assert.ok(elapsed < 6000, `the failure arrives within the command deadline (took ${elapsed} ms)`);
        assert.equal(lab.plug("p1").isOn(), false);

        assert.equal(lab.app!.core.resolve("Lampada").state.reachable, false, "the bridge now treats the plug as unreachable");
        await waitFor(() => alexa.device("Lampada")?.reachable === false, "the controller to see Reachable = false");
        assert.notEqual(alexa.device("Lampada")?.on, true, "the controller is not told the plug is on");
        assert.equal(alexa.device("Ventilatore")?.reachable, true, "the other plug is unaffected");

        const events = lab.app!.eventLog.recent();
        assert.ok(events.some(event => event.type === "command-failed" && event.deviceName === "Lampada"));
        assert.ok(events.some(event => event.type === "device-unreachable" && event.deviceName === "Lampada"));
        assert.ok(lab.app!.core.metrics.failed >= 1);
    });

    it("fails further commands to the unreachable plug fast", async () => {
        const alexa = lab.alexa!;
        const startedAt = Date.now();
        await assert.rejects(alexa.setOnOff("Lampada", true));
        const elapsed = Date.now() - startedAt;
        assert.ok(elapsed < 2500, `fast enough for a voice assistant (took ${elapsed} ms)`);
    });

    it("keeps serving the other plug during the outage", async () => {
        const alexa = lab.alexa!;
        await alexa.setOnOff("Ventilatore", true);
        assert.equal(lab.plug("p2").isOn(), true);
    });

    it("reconnects on its own and resynchronises the state", async () => {
        const alexa = lab.alexa!;
        // Someone switches the plug by hand while it is cut off.
        await lab.plug("p1").setLocally(true);
        lab.net.setIsolated("plug-p1", false);

        await waitFor(() => lab.app!.core.resolve("Lampada").state.reachable, "the bridge to reconnect", 90_000);
        await waitFor(() => alexa.device("Lampada")?.reachable === true, "the controller to see Reachable = true");
        await waitFor(() => alexa.device("Lampada")?.on === true, "the controller to see the state changed meanwhile");

        await alexa.setOnOff("Lampada", false);
        assert.equal(lab.plug("p1").isOn(), false);
        assert.ok(lab.app!.eventLog.recent().some(event => event.type === "device-reachable" && event.deviceName === "Lampada"));
    });

    it("recovers when the plug loses power and comes back", async () => {
        const alexa = lab.alexa!;
        await lab.plug("p2").powerOff();
        await waitFor(() => alexa.device("Ventilatore")?.reachable === false, "the controller to see the plug gone", 40_000);
        await lab.plug("p2").powerOn();
        await waitFor(() => alexa.device("Ventilatore")?.reachable === true, "the controller to see the plug back", 90_000);
        await alexa.setOnOff("Ventilatore", false);
        assert.equal(lab.plug("p2").isOn(), false);
    });
});

describe("silent loss of a plug without any command", () => {
    let lab: Lab;

    before(async () => {
        lab = await Lab.create();
        await lab.addPlug("p1");
        await lab.startBridge();
        await lab.pair("p1", "Lampada");
        const alexa = await lab.pairAlexa();
        await waitFor(() => alexa.devices().length === 1, "the bridged device");
    });

    after(async () => {
        await lab.dispose();
    });

    it("is noticed through the subscription and reported to the controller", async () => {
        const alexa = lab.alexa!;
        lab.net.setIsolated("plug-p1", true);
        // Matter declares the subscription dead after the report interval plus the retransmission budget.
        await waitFor(() => lab.app!.core.resolve("Lampada").state.reachable === false, "the bridge to notice the outage", 90_000);
        await waitFor(() => alexa.device("Lampada")?.reachable === false, "the controller to see Reachable = false");

        lab.net.setIsolated("plug-p1", false);
        await waitFor(() => alexa.device("Lampada")?.reachable === true, "the controller to see the plug back", 120_000);
    });
});

describe("temporary loss of the link between controller and bridge", () => {
    let lab: Lab;

    before(async () => {
        lab = await Lab.create();
        await lab.addPlug("p1");
        await lab.startBridge();
        await lab.pair("p1", "Lampada");
        const alexa = await lab.pairAlexa();
        await waitFor(() => alexa.devices().length === 1, "the bridged device");
    });

    after(async () => {
        await lab.dispose();
    });

    it("catches up with changes made during the outage", async () => {
        const alexa = lab.alexa!;
        lab.net.setIsolated("alexa", true);
        await lab.plug("p1").setLocally(true);
        await waitFor(() => lab.app!.core.resolve("Lampada").state.on === true, "the bridge to learn the change");
        assert.equal(alexa.device("Lampada")?.on, false, "the cut-off controller cannot know yet");

        lab.net.setIsolated("alexa", false);
        await waitFor(() => alexa.device("Lampada")?.on === true, "the controller to catch up", 120_000);
        await alexa.setOnOff("Lampada", false);
        assert.equal(lab.plug("p1").isOn(), false);
    });
});

describe("device lifecycle", () => {
    let lab: Lab;

    before(async () => {
        lab = await Lab.create();
        await lab.addPlug("p1", { serialNumber: "SN-AAAA-0001" });
        await lab.addPlug("strip", { sockets: 2, serialNumber: "SN-STRIP-0002", productName: "Power Strip" });
        await lab.startBridge();
    });

    after(async () => {
        await lab.dispose();
    });

    it("registers every socket of a multi-socket unit", async () => {
        const keys = await lab.pair("strip", "Ciabatta");
        assert.equal(keys.length, 2);
        const names = lab.app!.core.devices().map(device => device.record.name).sort();
        assert.deepEqual(names, ["Ciabatta 1", "Ciabatta 2"]);

        const alexa = await lab.pairAlexa();
        await waitFor(() => alexa.devices().length === 2, "both sockets");
        await alexa.setOnOff("Ciabatta 2", true);
        assert.equal(lab.plug("strip").isOn(1), true);
        assert.equal(lab.plug("strip").isOn(0), false);
    });

    it("refuses to pair with the bridge's own setup code", async () => {
        const own = lab.app!.matterBridge!.pairingInfo().manualPairingCode;
        await assert.rejects(
            lab.app!.matter!.pair({ pairingCode: own, timeoutSeconds: 5 }),
            (error: unknown) => error instanceof BridgeError && error.code === "bad-request",
        );
    });

    it("does not duplicate a plug that is reset and paired again", async () => {
        const alexa = lab.alexa!;
        await lab.pair("p1", "Lampada");
        await waitFor(() => alexa.device("Lampada") !== undefined, "the new device at the controller");
        const idBefore = lab.app!.core.resolve("Lampada").record.id;
        const endpointBefore = alexa.device("Lampada")!.endpoint;
        const nodeBefore = lab.app!.matter!.nodes().length;

        await lab.plug("p1").factoryReset();
        // The user pairs it again right away, before the bridge had a chance to notice the reset on its own, and
        // does not bother to repeat the name.
        await lab.pair("p1");

        const lampade = lab.app!.core.devices().filter(device => device.record.info.serialNumber === "SN-AAAA-0001");
        assert.equal(lampade.length, 1, "exactly one device for the physical plug");
        assert.equal(lampade[0]!.record.id, idBefore, "it kept its identity");
        assert.equal(lampade[0]!.record.name, "Lampada", "it kept the name the user gave it");
        await waitFor(() => alexa.device("Lampada")?.reachable === true, "the controller to see it reachable again");
        assert.equal(alexa.device("Lampada")!.endpoint, endpointBefore, "the controller sees the same endpoint");
        assert.equal(alexa.devices().filter(view => view.label === "Lampada").length, 1);
        assert.ok(lab.app!.eventLog.recent().some(event => event.type === "device-rebound"));

        await alexa.setOnOff("Lampada", true);
        assert.equal(lab.plug("p1").isOn(), true);
        await waitFor(() => lab.app!.matter!.nodes().length === nodeBefore, "the stale pairing to be cleaned up", 30_000);
    });

    it("renames a device for the controller", async () => {
        const alexa = lab.alexa!;
        const id = lab.app!.core.resolve("Lampada").record.id;
        lab.app!.core.rename(id, "Lampada studio");
        await waitFor(() => alexa.device("Lampada studio") !== undefined, "the new label at the controller");
        assert.throws(() => lab.app!.core.rename(id, "Ciabatta 1"), /already named/);
    });

    it("hides and shows a device without unpairing it", async () => {
        const alexa = lab.alexa!;
        const id = lab.app!.core.resolve("Ciabatta 1").record.id;
        lab.app!.core.setExposure(id, []);
        await waitFor(() => alexa.device("Ciabatta 1") === undefined, "the hidden device to disappear");
        assert.equal(lab.plug("strip").fabricCount, 1, "the plug is still paired with the bridge");
        lab.app!.core.setExposure(id, ["matter"]);
        await waitFor(() => alexa.device("Ciabatta 1") !== undefined, "the device to come back");
    });

    it("lets another ecosystem be added to a plug through a pairing window", async () => {
        const nodeId = lab.app!.matter!.nodeIdOf(lab.app!.core.resolve("Lampada studio").record.sourceKey)!;
        const window = await lab.app!.matter!.openPairingWindow(nodeId, 180);
        assert.match(window.manualPairingCode, /^\d{11}$/);
        assert.ok(window.qrPairingCode.startsWith("MT:"));
    });

    it("removes a plug: unpaired from the bridge and gone for the controller", async () => {
        const alexa = lab.alexa!;
        const id = lab.app!.core.resolve("Lampada studio").record.id;
        await lab.app!.core.forget(id, { force: false });
        assert.equal(lab.app!.core.device(id), undefined);
        await waitFor(() => alexa.device("Lampada studio") === undefined, "the device to disappear at the controller");
        await waitFor(() => lab.plug("p1").fabricCount === 0, "the plug to drop the bridge's fabric");
        assert.equal(alexa.devices().length, 2, "the power strip sockets remain");
    });
});

describe("removing one socket of a multi-socket unit", () => {
    let lab: Lab;

    before(async () => {
        lab = await Lab.create();
        await lab.addPlug("strip", { sockets: 2, serialNumber: "SN-STRIP-0009" });
        await lab.startBridge();
        await lab.pair("strip", "Ciabatta");
    });

    after(async () => {
        await lab.dispose();
    });

    it("is refused unless the whole unit is meant, because all sockets are unpaired together", async () => {
        const core = lab.app!.core;
        const first = core.resolve("Ciabatta 1").record.id;
        assert.deepEqual(core.siblings(first).map(sibling => sibling.record.name), ["Ciabatta 2"]);
        await assert.rejects(
            core.forget(first, { force: false }),
            (error: unknown) => error instanceof BridgeError && error.code === "conflict" && /Ciabatta 2/.test(error.message),
        );
        assert.equal(core.devices().length, 2, "nothing was removed");
        assert.equal(lab.plug("strip").fabricCount, 1, "the unit is still paired");

        await core.forget(first, { force: false, wholeUnit: true });
        assert.equal(core.devices().length, 0);
        await waitFor(() => lab.plug("strip").fabricCount === 0, "the unit to drop the bridge's fabric");
    });
});

describe("pairing of the bridge with the controller", () => {
    let lab: Lab;

    before(async () => {
        lab = await Lab.create();
        await lab.startBridge({ virtualDevices: [{ id: "test", name: "Presa di prova" }] });
    });

    after(async () => {
        await lab.dispose();
    });

    it("exposes a virtual test device without any plug", async () => {
        const alexa = await lab.pairAlexa();
        await waitFor(() => alexa.device("Presa di prova") !== undefined, "the virtual device");
        await alexa.setOnOff("Presa di prova", true);
        await waitFor(() => alexa.device("Presa di prova")?.on === true, "the state to come back");
        assert.equal(lab.app!.core.resolve("Presa di prova").state.on, true);
    });

    it("does not accept a second controller unless a pairing window is opened", async () => {
        const bridge = lab.app!.matterBridge!;
        assert.equal(bridge.pairingInfo().windowOpen, false, "the real state of the window is reported");
        const info = await bridge.openPairingWindow();
        assert.equal(info.windowOpen, true);
    });

    it("can be reset to factory state and paired again", async () => {
        const bridge = lab.app!.matterBridge!;
        const codeBefore = bridge.pairingInfo().manualPairingCode;
        await bridge.factoryReset();
        assert.equal(bridge.fabrics().length, 0);
        assert.notEqual(bridge.pairingInfo().manualPairingCode, codeBefore, "the old setup code is no longer valid");
        assert.equal(lab.app!.core.devices().length, 1, "the devices themselves are untouched");

        await lab.stopAlexa();
        lab.net.clearStorage("alexa");
        const alexa = await lab.pairAlexa();
        await waitFor(() => alexa.device("Presa di prova") !== undefined, "the device after the new pairing");
        await alexa.setOnOff("Presa di prova", false);
        assert.equal(lab.app!.core.resolve("Presa di prova").state.on, false);
    });
});
