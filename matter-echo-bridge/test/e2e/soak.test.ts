import assert from "node:assert/strict";
import { after, before, describe, it } from "node:test";
import { waitFor } from "../../src/sim/MatterTestController.js";
import { Lab } from "../helpers/lab.js";

/** Length of the soak run. Raise MEB_SOAK_SECONDS for a long stability run, e.g. 3600. */
const SOAK_SECONDS = Number(process.env.MEB_SOAK_SECONDS ?? 20);
const PLUGS = ["a", "b", "c"] as const;

describe(`soak: ${SOAK_SECONDS} s of mixed traffic with outages`, () => {
    let lab: Lab;

    before(async () => {
        lab = await Lab.create();
        await lab.startBridge();
        for (const id of PLUGS) {
            await lab.addPlug(id);
            await lab.pair(id, `Presa ${id}`);
        }
        const alexa = await lab.pairAlexa();
        await waitFor(() => alexa.devices().length === PLUGS.length, "all bridged devices");
    });

    after(async () => {
        await lab.dispose();
    });

    it("never confirms a command that did not happen and converges to the real state", { timeout: (SOAK_SECONDS + 300) * 1000 }, async () => {
        const alexa = lab.alexa!;
        const isolated = new Set<string>();
        // A fixed seed makes a failing run repeatable.
        let seed = 20261202;
        const random = () => {
            seed = (seed * 1664525 + 1013904223) >>> 0;
            return seed / 2 ** 32;
        };
        const pick = <T>(items: readonly T[]): T => items[Math.floor(random() * items.length)]!;

        let commands = 0;
        let confirmed = 0;
        let refused = 0;
        let buttonPresses = 0;
        let outages = 0;
        const heapBefore = process.memoryUsage().heapUsed;
        const deadline = Date.now() + SOAK_SECONDS * 1000;

        while (Date.now() < deadline) {
            const id = pick(PLUGS);
            const label = `Presa ${id}`;
            const roll = random();
            if (roll < 0.6) {
                const on = random() < 0.5;
                commands++;
                const before = lab.plug(id).isOn();
                const cutOff = isolated.has(id);
                // After an outage the bridge reports the plug unreachable until its session is back.
                const reportedReachable = lab.app!.core.resolve(label).state.reachable;
                const ok = await alexa.setOnOff(label, on).then(
                    () => true,
                    () => false,
                );
                if (ok) {
                    confirmed++;
                    assert.equal(lab.plug(id).isOn(), on, `${label}: a confirmed command took effect`);
                    assert.equal(cutOff, false, `${label}: a cut-off plug cannot confirm`);
                } else {
                    refused++;
                    if (!cutOff && reportedReachable) {
                        const events = lab.app!.eventLog.recent({ limit: 6 }).map(event => `${event.ts.slice(11, 23)} ${event.type} ${event.deviceName ?? ""}: ${event.message}`);
                        const nodes = JSON.stringify(lab.app!.matter!.nodes().map(node => `${node.sourceKeys.join()}=${node.connection}`));
                        assert.fail(`${label}: refused although it was online and reported reachable\n${events.join("\n")}\n${nodes}`);
                    }
                    assert.equal(lab.plug(id).isOn(), before, `${label}: a refused command changed nothing`);
                }
            } else if (roll < 0.9) {
                await lab.plug(id).pressButton();
                buttonPresses++;
            } else if (isolated.has(id)) {
                lab.net.setIsolated(`plug-${id}`, false);
                isolated.delete(id);
            } else if (isolated.size === 0) {
                lab.net.setIsolated(`plug-${id}`, true);
                isolated.add(id);
                outages++;
            }
            await new Promise(resolve => setTimeout(resolve, 20 + Math.floor(random() * 80)));
        }

        for (const id of isolated) {
            lab.net.setIsolated(`plug-${id}`, false);
        }
        // Everything settles on the truth: the plug, the bridge and the controller agree.
        for (const id of PLUGS) {
            const label = `Presa ${id}`;
            await waitFor(() => alexa.device(label)?.reachable === true, `${label} reachable at the controller`, 180_000);
            await waitFor(
                () => alexa.device(label)?.on === lab.plug(id).isOn() && lab.app!.core.resolve(label).state.on === lab.plug(id).isOn(),
                `${label} state agreed by plug, bridge and controller`,
                60_000,
            );
        }
        assert.equal(lab.app!.core.devices().length, PLUGS.length, "no device appeared or vanished");
        assert.equal(alexa.devices().length, PLUGS.length);

        const heapGrowthMb = (process.memoryUsage().heapUsed - heapBefore) / 1024 / 1024;
        console.log(
            `# soak: ${commands} commands (${confirmed} confirmed, ${refused} refused during outages), ${buttonPresses} button presses, ${outages} outages, heap growth ${heapGrowthMb.toFixed(1)} MB`,
        );
        assert.ok(commands > 0 && confirmed > 0);
    });
});
