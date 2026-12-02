import { Environment } from "@matter/main";
import assert from "node:assert/strict";
import { createSocket } from "node:dgram";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, before, describe, it } from "node:test";
import { BridgeApp } from "../../src/app/BridgeApp.js";
import { buildConfig } from "../../src/core/Config.js";
import { MatterTestController, waitFor } from "../../src/sim/MatterTestController.js";
import { SimulatedPlug } from "../../src/sim/SimulatedPlug.js";
import "../helpers/quiet.js";

/**
 * The same chain as the simulated tests, but over the host's real network stack: real UDP sockets, real mDNS
 * multicast, real IPv6. It needs IPv6 and multicast on the host and is skipped where they are missing.
 */
function ipv6Usable(): Promise<boolean> {
    return new Promise(resolve => {
        const socket = createSocket("udp6");
        socket.once("error", () => resolve(false));
        socket.bind(0, "::", () => socket.close(() => resolve(true)));
    });
}

const usable = await ipv6Usable();

describe("real network stack", { skip: usable ? false : "this host has no IPv6" }, () => {
    let dataDir: string;
    let plug: SimulatedPlug;
    let app: BridgeApp;
    let echo: MatterTestController;

    before(async () => {
        dataDir = await mkdtemp(join(tmpdir(), "meb-real-"));
        const config = buildConfig({
            dataDir,
            controller: { port: 5541, subscribeMaxIntervalSeconds: 5 },
            matterBridge: { port: 5540 },
        });
        app = new BridgeApp({ config });
        // All nodes of this test share the process-wide environment, and so one mDNS responder and one storage root.
        plug = await SimulatedPlug.create({ environment: Environment.default, id: "real-plug", port: 5560, serialNumber: "REAL-TEST-0001" });
        await app.start();
    });

    after(async () => {
        await echo?.close().catch(() => undefined);
        await app?.stop().catch(() => undefined);
        await plug?.powerOff().catch(() => undefined);
        await rm(dataDir, { recursive: true, force: true });
    });

    it("discovers and pairs a plug over mDNS and UDP", { timeout: 120_000 }, async () => {
        const found = await app.matter!.discover(5);
        assert.ok(found.length >= 1, "the plug is visible in pairing mode");
        const result = await app.matter!.pair({ pairingCode: plug.manualPairingCode, name: "Presa reale", timeoutSeconds: 60 });
        assert.equal(result.sourceKeys.length, 1);
        assert.equal(app.core.resolve("Presa reale").state.reachable, true);
    });

    it("is commissioned on port 5540 and switches the plug end to end", { timeout: 120_000 }, async () => {
        echo = await MatterTestController.create(Environment.default, { id: "real-echo", port: 5543, fabricLabel: "Real test" });
        await echo.commission(app.matterBridge!.pairingInfo().manualPairingCode, 60);
        await waitFor(() => echo.device("Presa reale") !== undefined, "the bridged plug", 30_000);

        await echo.setOnOff("Presa reale", true);
        assert.equal(plug.isOn(), true);
        await waitFor(() => echo.device("Presa reale")?.on === true, "the ON state at the controller");

        await plug.pressButton();
        await waitFor(() => echo.device("Presa reale")?.on === false, "the button press at the controller", 15_000);
        assert.equal(app.core.metrics.failed, 0);
    });
});
