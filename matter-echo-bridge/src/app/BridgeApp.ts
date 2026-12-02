import { Environment } from "@matter/main";
import { randomBytes } from "node:crypto";
import { join } from "node:path";
import { BridgeCore } from "../core/BridgeCore.js";
import { type BridgeConfig, configWarnings } from "../core/Config.js";
import { DeviceRegistry } from "../core/DeviceRegistry.js";
import { EventLog } from "../core/EventLog.js";
import { BridgeError, describeError } from "../core/errors.js";
import { ensurePrivateDir, readJsonFile, writeFileAtomic } from "../core/fsutil.js";
import { createLog, type Log } from "../core/log.js";
import type { Exposer } from "../northbound/Exposer.js";
import { MatterBridgeExposer } from "../northbound/matter/MatterBridgeExposer.js";
import { WemoExposer } from "../northbound/wemo/WemoExposer.js";
import type { DeviceSource } from "../southbound/DeviceSource.js";
import { MatterControllerSource } from "../southbound/matter/MatterControllerSource.js";
import { VirtualSource } from "../southbound/virtual/VirtualSource.js";
import { BRIDGE_VERSION } from "./version.js";

export { BRIDGE_VERSION } from "./version.js";

export interface BridgeAppOptions {
    config: BridgeConfig;
    /**
     * The matter.js environment to run in. Defaults to the process-wide Node.js environment, configured to keep the
     * Matter storage inside the data directory. Tests pass the environment of a simulated host.
     */
    environment?: Environment;
    /** Additional exposers, started after the built-in ones. */
    exposers?: (app: BridgeApp) => Exposer[];
}

interface Identity {
    serialNumber: string;
}

/**
 * The composition root: builds the core, the sources and the exposers from a configuration and runs them.
 *
 * Start order matters. The sources come first and get a moment to connect to their devices, so that the exposers go
 * online with real states. Stop order is the reverse, and everything pending is written to disk before {@link stop}
 * resolves.
 */
export class BridgeApp {
    readonly config: BridgeConfig;
    readonly environment: Environment;
    readonly #log: Log = createLog("App");
    readonly #extraExposers: ((app: BridgeApp) => Exposer[]) | undefined;
    readonly #sources: DeviceSource[] = [];
    readonly #exposers: Exposer[] = [];
    #core: BridgeCore | undefined;
    #registry: DeviceRegistry | undefined;
    #eventLog: EventLog | undefined;
    #matter: MatterControllerSource | undefined;
    #matterBridge: MatterBridgeExposer | undefined;
    #wemo: WemoExposer | undefined;
    #startedAt: number | undefined;
    #running = false;
    #starting: Promise<void> | undefined;
    #stopRequested = false;

    constructor(options: BridgeAppOptions) {
        this.config = options.config;
        this.environment = options.environment ?? prepareDefaultEnvironment(options.config);
        this.#extraExposers = options.exposers;
    }

    get core(): BridgeCore {
        return this.#require(this.#core);
    }

    get eventLog(): EventLog {
        return this.#require(this.#eventLog);
    }

    /** The Matter controller, or `undefined` when it is disabled. */
    get matter(): MatterControllerSource | undefined {
        return this.#matter;
    }

    /** The Matter bridge, or `undefined` when it is disabled. */
    get matterBridge(): MatterBridgeExposer | undefined {
        return this.#matterBridge;
    }

    /** The WeMo emulation, or `undefined` when it is disabled. */
    get wemo(): WemoExposer | undefined {
        return this.#wemo;
    }

    get exposers(): readonly Exposer[] {
        return this.#exposers;
    }

    get running(): boolean {
        return this.#running;
    }

    /**
     * Starts the bridge. A {@link stop} that arrives while the start is still under way interrupts it at its next
     * step; the start then rejects and leaves nothing running.
     */
    async start(): Promise<void> {
        if (this.#running) {
            return;
        }
        if (this.#starting === undefined) {
            this.#stopRequested = false;
            this.#starting = this.#startUp().finally(() => {
                this.#starting = undefined;
            });
        }
        await this.#starting;
    }

    /** Throws when a stop was requested, so that a start in progress unwinds instead of running to completion. */
    #checkpoint(): void {
        if (this.#stopRequested) {
            throw new BridgeError("conflict", "Startup was interrupted by a stop request");
        }
    }

    async #startUp(): Promise<void> {
        const { config } = this;
        await ensurePrivateDir(config.dataDir);
        for (const warning of configWarnings(config)) {
            this.#log.warn(`Configuration: ${warning}`);
        }

        const eventLog = new EventLog({ file: join(config.dataDir, "events.jsonl"), log: createLog("Events") });
        const registry = await DeviceRegistry.load(join(config.dataDir, "devices.json"), createLog("Registry"));
        const core = new BridgeCore({
            registry,
            eventLog,
            log: createLog("Core"),
            defaultExposure: config.devices.defaultExposure,
            commandTimeoutMs: config.commands.timeoutMs,
            unreachableCommandTimeoutMs: config.commands.unreachableTimeoutMs,
        });
        this.#eventLog = eventLog;
        this.#registry = registry;
        this.#core = core;
        const identity = await loadIdentity(config.dataDir);

        try {
            this.#checkpoint();
            if (config.virtualDevices.length > 0) {
                await this.#startSource(new VirtualSource(config.virtualDevices, createLog("VirtualSource")));
            }
            this.#checkpoint();
            if (config.controller.enabled) {
                const matter = new MatterControllerSource({
                    environment: this.environment,
                    log: createLog("MatterSource"),
                    eventLog,
                    fabricLabel: config.controller.fabricLabel,
                    port: config.controller.port,
                    ipv4: config.network.ipv4,
                    subscribeMaxIntervalSeconds: config.controller.subscribeMaxIntervalSeconds || undefined,
                    ble: config.controller.ble,
                    ownBridge: () => this.#matterBridge?.setupData(),
                });
                this.#matter = matter;
                await this.#startSource(matter);
                await matter.waitUntilSettled(config.controller.startupSettleSeconds * 1000, () => this.#stopRequested);
            }

            this.#checkpoint();
            if (config.matterBridge.enabled) {
                const bridge = new MatterBridgeExposer({
                    environment: this.environment,
                    core,
                    log: createLog("MatterBridge"),
                    eventLog,
                    port: config.matterBridge.port,
                    ipv4: config.network.ipv4,
                    name: config.matterBridge.name,
                    vendorName: config.matterBridge.vendorName,
                    productName: config.matterBridge.productName,
                    vendorId: config.matterBridge.vendorId,
                    productId: config.matterBridge.productId,
                    serialNumber: identity.serialNumber,
                });
                this.#matterBridge = bridge;
                await this.#startExposer(bridge);
            }
            this.#checkpoint();
            if (config.wemo.enabled) {
                const wemo = new WemoExposer({
                    core,
                    log: createLog("Wemo"),
                    eventLog,
                    basePort: config.wemo.basePort,
                    address: config.wemo.address,
                    ssdpPort: config.wemo.ssdpPort,
                    allowedClients: config.wemo.allowedClients,
                });
                this.#wemo = wemo;
                await this.#startExposer(wemo);
            }
            for (const exposer of this.#extraExposers?.(this) ?? []) {
                await this.#startExposer(exposer);
            }
            this.#checkpoint();
        } catch (error) {
            if (!this.#stopRequested) {
                this.#log.error(`Startup failed: ${describeError(error)}`);
            }
            await this.#tearDown();
            throw error;
        }

        this.#startedAt = Date.now();
        this.#running = true;
        eventLog.record({
            level: "info",
            type: "startup",
            message: `Bridge ${BRIDGE_VERSION} started with ${core.devices().length} device(s)`,
        });
    }

    /** Stops the bridge, also when it is still starting. Resolves once everything is closed and saved. */
    async stop(): Promise<void> {
        this.#stopRequested = true;
        // A start under way sees the request at its next step and cleans up after itself.
        await this.#starting?.catch(() => undefined);
        await this.#tearDown();
    }

    async #tearDown(): Promise<void> {
        const wasRunning = this.#running;
        this.#running = false;
        for (const exposer of this.#exposers.splice(0).reverse()) {
            await exposer.stop().catch(error => this.#log.error(`Stopping the ${exposer.channel} exposer failed: ${describeError(error)}`));
        }
        for (const source of this.#sources.splice(0).reverse()) {
            await source.stop().catch(error => this.#log.error(`Stopping the ${source.kind} source failed: ${describeError(error)}`));
        }
        this.#matter = undefined;
        this.#matterBridge = undefined;
        this.#wemo = undefined;
        if (wasRunning) {
            this.#eventLog?.record({ level: "info", type: "shutdown", message: "Bridge stopped" });
        }
        await this.#registry?.flush();
        await this.#eventLog?.flush();
        this.#core?.events.removeAllListeners();
    }

    /** A snapshot of the whole bridge for the admin API. */
    status(): Record<string, unknown> {
        const core = this.core;
        return {
            version: BRIDGE_VERSION,
            running: this.#running,
            uptimeSeconds: this.#startedAt === undefined ? 0 : Math.round((Date.now() - this.#startedAt) / 1000),
            dataDir: this.config.dataDir,
            devices: core.devices().map(device => ({
                id: device.record.id,
                name: device.record.name,
                kind: device.record.kind,
                source: device.record.source,
                sourceKey: device.record.sourceKey,
                exposure: device.record.exposure,
                on: device.state.on ?? null,
                reachable: device.state.reachable,
                lastError: device.state.lastError ?? null,
                info: device.record.info,
            })),
            commands: core.metrics,
            events: this.eventLog.counts,
            sources: Object.fromEntries(this.#sources.map(source => [source.kind, source.status()])),
            exposers: Object.fromEntries(this.#exposers.map(exposer => [exposer.channel, exposer.status()])),
        };
    }

    async #startSource(source: DeviceSource): Promise<void> {
        const sink = this.core.addSource(source);
        this.#sources.push(source);
        await source.start(sink);
    }

    async #startExposer(exposer: Exposer): Promise<void> {
        this.#exposers.push(exposer);
        await exposer.start();
    }

    #require<T>(value: T | undefined): T {
        if (value === undefined) {
            throw new Error("The bridge has not been started");
        }
        return value;
    }
}

/**
 * Points the process-wide matter.js environment at the data directory. The Matter storage holds the operational
 * keys of the bridge's fabric and of its pairing with Alexa, so it lives inside the owner-only data directory.
 */
export function prepareDefaultEnvironment(config: BridgeConfig): Environment {
    const environment = Environment.default;
    environment.vars.set("storage.path", join(config.dataDir, "matter"));
    if (config.network.interface !== undefined) {
        environment.vars.set("mdns.networkInterface", config.network.interface);
    }
    return environment;
}

/** Loads the installation's identity, creating it on first start. */
async function loadIdentity(dataDir: string): Promise<Identity> {
    const file = join(dataDir, "identity.json");
    const existing = await readJsonFile<Identity>(file);
    if (existing !== undefined && typeof existing.serialNumber === "string" && existing.serialNumber.length > 0) {
        return existing;
    }
    const identity: Identity = { serialNumber: `MEB-${randomBytes(6).toString("hex").toUpperCase()}` };
    await writeFileAtomic(file, `${JSON.stringify(identity, undefined, 2)}\n`);
    return identity;
}
