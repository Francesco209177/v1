import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, it } from "node:test";
import { BridgeApp } from "../../src/app/BridgeApp.js";
import { buildConfig } from "../../src/core/Config.js";
import "../helpers/quiet.js";

const BASE_PORT = 46000 + Math.floor(Math.random() * 5000);
const SSDP_PORT = 30000 + Math.floor(Math.random() * 5000);

function configFor(dataDir: string) {
    return buildConfig({
        dataDir,
        controller: { enabled: false },
        matterBridge: { enabled: false },
        wemo: { enabled: true, address: "127.0.0.1", ssdpPort: SSDP_PORT, basePort: BASE_PORT },
        devices: { defaultExposure: ["wemo"] },
        virtualDevices: [
            { id: "a", name: "A" },
            { id: "b", name: "B" },
        ],
    });
}

describe("bridge application lifecycle", () => {
    it("can be stopped while it is still starting and leaves nothing running", async () => {
        const dataDir = await mkdtemp(join(tmpdir(), "meb-app-"));
        try {
            const app = new BridgeApp({ config: configFor(dataDir) });
            const starting = app.start().then(
                () => "started",
                () => "interrupted",
            );
            // The stop request arrives in the middle of the start, as a SIGTERM during boot does.
            await app.stop();
            assert.equal(await starting, "interrupted");
            assert.equal(app.running, false);

            // Nothing is left listening: the same ports can be taken again at once.
            const again = new BridgeApp({ config: configFor(dataDir) });
            await again.start();
            assert.equal(again.running, true);
            const port = again.wemo!.portOf(again.core.resolve("A").record.id)!;
            assert.equal((await fetch(`http://127.0.0.1:${port}/setup.xml`)).status, 200);
            await again.stop();
            await assert.rejects(fetch(`http://127.0.0.1:${port}/setup.xml`));
        } finally {
            await rm(dataDir, { recursive: true, force: true });
        }
    });

    it("treats a second start and a second stop as no-ops", async () => {
        const dataDir = await mkdtemp(join(tmpdir(), "meb-app-"));
        try {
            const app = new BridgeApp({ config: configFor(dataDir) });
            await Promise.all([app.start(), app.start()]);
            assert.equal(app.core.devices().length, 2);
            await app.stop();
            await app.stop();
            assert.equal(app.running, false);
        } finally {
            await rm(dataDir, { recursive: true, force: true });
        }
    });
});
