import { Logger } from "@matter/main";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { BridgeApp } from "../app/BridgeApp.js";
import { buildConfig } from "../core/Config.js";
import { describeError } from "../core/errors.js";
import { MatterTestController, waitFor } from "./MatterTestController.js";
import { SimulatedNetwork } from "./SimulatedNetwork.js";
import { SimulatedPlug } from "./SimulatedPlug.js";

export interface SelfTestStep {
    name: string;
    ok: boolean;
    ms: number;
    detail?: string;
}

/**
 * Runs the whole chain on a simulated network inside this process: a Matter plug, the bridge and a controller in
 * the role of the Echo. Nothing touches the real network or the installation's data, so the test can run anywhere,
 * also while the real bridge is running.
 *
 * A pass shows that this installation (Node.js, matter.js, the bridge's own code) works end to end. It says nothing
 * about the home network or about real devices; `diagnose` covers those.
 */
export async function runSelfTest(onStep?: (step: SelfTestStep) => void): Promise<SelfTestStep[]> {
    const previousLevel = Logger.level;
    Logger.level = "fatal";
    const steps: SelfTestStep[] = [];
    const dataDir = await mkdtemp(join(tmpdir(), "meb-selftest-"));
    const net = new SimulatedNetwork();
    let plug: SimulatedPlug | undefined;
    let app: BridgeApp | undefined;
    let echo: MatterTestController | undefined;

    const config = buildConfig({
        dataDir,
        controller: { subscribeMaxIntervalSeconds: 3, startupSettleSeconds: 5 },
        commands: { timeoutMs: 3000, unreachableTimeoutMs: 800 },
    });
    const startBridge = async () => {
        app = new BridgeApp({ config, environment: net.createEnvironment("bridge") });
        await app.start();
    };

    let failed = false;
    const step = async (name: string, action: () => Promise<string | void>): Promise<void> => {
        if (failed) {
            return;
        }
        const startedAt = Date.now();
        let result: SelfTestStep;
        try {
            const detail = await action();
            result = { name, ok: true, ms: Date.now() - startedAt, detail: detail ?? undefined };
        } catch (error) {
            failed = true;
            result = { name, ok: false, ms: Date.now() - startedAt, detail: describeError(error) };
        }
        steps.push(result);
        onStep?.(result);
    };

    try {
        await step("Presa Matter simulata in rete", async () => {
            plug = await SimulatedPlug.create({ environment: net.createEnvironment("plug"), id: "selftest-plug" });
        });
        await step("Avvio del bridge (controller + bridge Matter)", startBridge);
        await step("Il controller del bridge vede la presa in modalità di abbinamento", async () => {
            const found = await app!.matter!.discover(3);
            if (found.length !== 1) {
                throw new Error(`trovati ${found.length} dispositivi invece di 1`);
            }
        });
        await step("Abbinamento della presa al bridge", async () => {
            await app!.matter!.pair({ pairingCode: plug!.manualPairingCode, name: "Presa di prova", timeoutSeconds: 30 });
        });
        await step("Un controller nel ruolo dell'Echo abbina il bridge", async () => {
            echo = await MatterTestController.create(net.createEnvironment("echo"), { fabricLabel: "Selftest" });
            await echo.commission(app!.matterBridge!.pairingInfo().manualPairingCode, 30);
            await waitFor(() => echo!.device("Presa di prova") !== undefined, "la presa tra i dispositivi del bridge");
        });
        await step("Comando ON dal controller: la presa si accende", async () => {
            await echo!.setOnOff("Presa di prova", true);
            if (!plug!.isOn()) {
                throw new Error("la presa è rimasta spenta");
            }
            await waitFor(() => echo!.device("Presa di prova")?.on === true, "lo stato ON sul controller");
        });
        await step("Pulsante sulla presa: il controller vede il nuovo stato", async () => {
            await plug!.pressButton();
            await waitFor(() => echo!.device("Presa di prova")?.on === false, "lo stato OFF sul controller");
        });
        await step("Riavvio del bridge: stessi dispositivi, controller ricollegato", async () => {
            const before = app!.core.devices().map(device => device.record.id);
            await app!.stop();
            await startBridge();
            const after = app!.core.devices().map(device => device.record.id);
            if (JSON.stringify(before) !== JSON.stringify(after)) {
                throw new Error("l'elenco dei dispositivi è cambiato");
            }
            await waitFor(() => echo!.connected && echo!.device("Presa di prova")?.reachable === true, "la riconnessione", 30_000);
            await echo!.setOnOff("Presa di prova", true);
        });
        await step("Presa scollegata dalla rete: il comando fallisce e risulta non raggiungibile", async () => {
            net.setIsolated("plug", true);
            let rejected = false;
            await echo!.setOnOff("Presa di prova", false).catch(() => {
                rejected = true;
            });
            if (!rejected) {
                throw new Error("il comando è stato confermato anche se la presa era scollegata");
            }
            await waitFor(() => echo!.device("Presa di prova")?.reachable === false, "lo stato non raggiungibile");
        });
        await step("Presa ricollegata: torna raggiungibile e comandabile", async () => {
            net.setIsolated("plug", false);
            await waitFor(() => echo!.device("Presa di prova")?.reachable === true, "il ritorno della presa", 90_000);
            await echo!.setOnOff("Presa di prova", false);
            if (plug!.isOn()) {
                throw new Error("la presa è rimasta accesa");
            }
        });
    } finally {
        await echo?.close().catch(() => undefined);
        await app?.stop().catch(() => undefined);
        await plug?.powerOff().catch(() => undefined);
        await rm(dataDir, { recursive: true, force: true });
        Logger.level = previousLevel;
    }
    return steps;
}
