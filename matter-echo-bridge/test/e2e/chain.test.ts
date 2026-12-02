import assert from "node:assert/strict";
import { after, before, describe, it } from "node:test";
import { waitFor } from "../../src/sim/MatterTestController.js";
import { Lab } from "../helpers/lab.js";

describe("plug -> bridge -> Alexa chain", () => {
    let lab: Lab;

    before(async () => {
        lab = await Lab.create();
        await lab.addPlug("p1", { productName: "Smart Plug Mini" });
        await lab.addPlug("p2", { productName: "Smart Plug Mini" });
        await lab.startBridge();
    });

    after(async () => {
        await lab.dispose();
    });

    it("finds plugs that are in pairing mode", async () => {
        const found = await lab.app!.matter!.discover(3);
        assert.equal(found.length, 2);
        assert.ok(found.every(device => device.deviceType === 0x010a), "both advertise as On/Off Plug-in Unit");
        assert.ok(found.every(device => device.addresses.length > 0));
    });

    it("pairs plugs and registers one device per socket", async () => {
        const keys1 = await lab.pair("p1", "Presa salotto");
        const keys2 = await lab.pair("p2", "Presa cucina");
        assert.equal(keys1.length, 1);
        assert.equal(keys2.length, 1);

        const devices = lab.app!.core.devices();
        assert.deepEqual(devices.map(device => device.record.name).sort(), ["Presa cucina", "Presa salotto"]);
        for (const device of devices) {
            assert.equal(device.record.source, "matter");
            assert.equal(device.record.kind, "plug");
            assert.deepEqual(device.record.exposure, ["matter"]);
            assert.equal(device.state.reachable, true);
            assert.equal(device.state.on, false);
            assert.ok(device.record.hardwareKey?.startsWith("serial:"), "serial number is used as hardware identity");
        }
        assert.equal(lab.plug("p1").fabricCount, 1);
    });

    it("lets a controller commission the bridge and see the plugs as bridged devices", async () => {
        const alexa = await lab.pairAlexa();
        await waitFor(() => alexa.devices().length === 2, "both bridged devices");
        const views = alexa.devices();
        assert.deepEqual(views.map(view => view.label).sort(), ["Presa cucina", "Presa salotto"]);
        assert.ok(views.every(view => view.reachable && view.on === false));
        // The aggregator is endpoint 1, so bridged devices start at endpoint 2.
        assert.ok(views.every(view => view.endpoint >= 2));

        const fabrics = lab.app!.matterBridge!.fabrics();
        assert.equal(fabrics.length, 1);
        assert.equal(fabrics[0]!.label, "Fake Alexa");
    });

    it("switches a plug from the controller and confirms the state", async () => {
        const alexa = lab.alexa!;
        await alexa.setOnOff("Presa salotto", true);
        assert.equal(lab.plug("p1").isOn(), true, "the plug switched before the command was acknowledged");
        assert.equal(lab.plug("p2").isOn(), false, "the other plug is untouched");
        await waitFor(() => alexa.device("Presa salotto")?.on === true, "controller to learn the ON state");

        await alexa.setOnOff("Presa salotto", false);
        assert.equal(lab.plug("p1").isOn(), false);
        await waitFor(() => alexa.device("Presa salotto")?.on === false, "controller to learn the OFF state");
    });

    it("handles Toggle", async () => {
        const alexa = lab.alexa!;
        await alexa.toggle("Presa cucina");
        assert.equal(lab.plug("p2").isOn(), true);
        await alexa.toggle("Presa cucina");
        assert.equal(lab.plug("p2").isOn(), false);
    });

    it("reports a change made at the plug itself to the controller", async () => {
        const alexa = lab.alexa!;
        await lab.plug("p2").pressButton();
        await waitFor(() => alexa.device("Presa cucina")?.on === true, "controller to see the button press");
        assert.equal(lab.app!.core.resolve("Presa cucina").state.on, true);
        await lab.plug("p2").pressButton();
        await waitFor(() => alexa.device("Presa cucina")?.on === false, "controller to see the second button press");
    });

    it("switches several plugs at the same time", async () => {
        const alexa = lab.alexa!;
        await Promise.all([alexa.setOnOff("Presa salotto", true), alexa.setOnOff("Presa cucina", true)]);
        assert.equal(lab.plug("p1").isOn(), true);
        assert.equal(lab.plug("p2").isOn(), true);
        await Promise.all([alexa.setOnOff("Presa salotto", false), alexa.setOnOff("Presa cucina", false)]);
        assert.equal(lab.plug("p1").isOn(), false);
        assert.equal(lab.plug("p2").isOn(), false);
        assert.equal(lab.app!.core.metrics.failed, 0);
    });
});
