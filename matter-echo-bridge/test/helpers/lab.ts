import { Logger } from "@matter/main";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { BridgeApp, type BridgeAppOptions } from "../../src/app/BridgeApp.js";
import { buildConfig, type BridgeConfig, DEFAULT_CONFIG } from "../../src/core/Config.js";
import { MatterTestController } from "../../src/sim/MatterTestController.js";
import { SimulatedNetwork } from "../../src/sim/SimulatedNetwork.js";
import { SimulatedPlug, type SimulatedPlugOptions } from "../../src/sim/SimulatedPlug.js";

// Tests are quiet unless MEB_TEST_LOG names a matter.js log level.
Logger.level = process.env.MEB_TEST_LOG ?? "fatal";

type DeepPartial<T> = { [K in keyof T]?: T[K] extends object ? DeepPartial<T[K]> : T[K] };

/**
 * A complete test installation on a simulated network: plugs, the bridge and a controller standing in for the Echo,
 * each on its own host.
 */
export class Lab {
    readonly net = new SimulatedNetwork();
    readonly plugs = new Map<string, SimulatedPlug>();
    dataDir = "";
    app: BridgeApp | undefined;
    alexa: MatterTestController | undefined;
    #configOverrides: DeepPartial<BridgeConfig> = {};

    static async create(): Promise<Lab> {
        const lab = new Lab();
        lab.dataDir = await mkdtemp(join(tmpdir(), "meb-test-"));
        return lab;
    }

    /** Plugs in a new simulated plug on its own host. */
    async addPlug(id: string, options?: Partial<SimulatedPlugOptions>): Promise<SimulatedPlug> {
        const plug = await SimulatedPlug.create({
            environment: this.net.createEnvironment(`plug-${id}`),
            id,
            ...options,
        });
        this.plugs.set(id, plug);
        return plug;
    }

    plug(id: string): SimulatedPlug {
        const plug = this.plugs.get(id);
        if (plug === undefined) {
            throw new Error(`No plug ${id}`);
        }
        return plug;
    }

    config(overrides: DeepPartial<BridgeConfig> = {}): BridgeConfig {
        this.#configOverrides = deepMerge(this.#configOverrides, overrides);
        const base: DeepPartial<BridgeConfig> = {
            dataDir: this.dataDir,
            controller: { subscribeMaxIntervalSeconds: 3, startupSettleSeconds: 5 },
            commands: { timeoutMs: 4000, unreachableTimeoutMs: 800 },
        };
        return buildConfig(deepMerge(base, this.#configOverrides), DEFAULT_CONFIG);
    }

    /** Starts the bridge on its host. After {@link stopBridge} this models a restart: same address, same data. */
    async startBridge(overrides: DeepPartial<BridgeConfig> = {}, options?: Partial<BridgeAppOptions>): Promise<BridgeApp> {
        if (this.app !== undefined) {
            throw new Error("The bridge is already running");
        }
        const app = new BridgeApp({
            config: this.config(overrides),
            environment: this.net.createEnvironment("bridge"),
            ...options,
        });
        await app.start();
        this.app = app;
        return app;
    }

    async stopBridge(): Promise<void> {
        const app = this.app;
        this.app = undefined;
        await app?.stop();
    }

    /** Starts the controller that plays the Echo. A second call after {@link stopAlexa} models a reboot of it. */
    async startAlexa(): Promise<MatterTestController> {
        if (this.alexa !== undefined) {
            throw new Error("The test controller is already running");
        }
        this.alexa = await MatterTestController.create(this.net.createEnvironment("alexa"), {
            fabricLabel: "Fake Alexa",
        });
        return this.alexa;
    }

    async stopAlexa(): Promise<void> {
        const alexa = this.alexa;
        this.alexa = undefined;
        await alexa?.close();
    }

    /** Pairs a plug with the bridge's controller using the plug's factory code. */
    async pair(id: string, name?: string): Promise<string[]> {
        const matter = this.app?.matter;
        if (matter === undefined) {
            throw new Error("The bridge's Matter controller is not running");
        }
        const result = await matter.pair({ pairingCode: this.plug(id).manualPairingCode, name, timeoutSeconds: 30 });
        return result.sourceKeys;
    }

    /** Pairs the test controller with the bridge, as adding the bridge in the Alexa app does. */
    async pairAlexa(): Promise<MatterTestController> {
        const bridge = this.app?.matterBridge;
        if (bridge === undefined) {
            throw new Error("The Matter bridge is not running");
        }
        const alexa = this.alexa ?? (await this.startAlexa());
        await alexa.commission(bridge.pairingInfo().manualPairingCode, 30);
        return alexa;
    }

    async dispose(): Promise<void> {
        await this.stopAlexa().catch(() => undefined);
        await this.stopBridge().catch(() => undefined);
        for (const plug of this.plugs.values()) {
            await plug.powerOff().catch(() => undefined);
        }
        this.plugs.clear();
        if (this.dataDir !== "") {
            await rm(this.dataDir, { recursive: true, force: true });
        }
    }
}

function deepMerge<T>(base: T, overlay: DeepPartial<T>): T {
    const result: Record<string, unknown> = { ...(base as Record<string, unknown>) };
    for (const [key, value] of Object.entries(overlay as Record<string, unknown>)) {
        const current = result[key];
        if (value !== null && typeof value === "object" && !Array.isArray(value) && current !== null && typeof current === "object" && !Array.isArray(current)) {
            result[key] = deepMerge(current, value as DeepPartial<typeof current>);
        } else if (value !== undefined) {
            result[key] = value;
        }
    }
    return result as T;
}
