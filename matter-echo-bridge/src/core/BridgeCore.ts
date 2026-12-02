import type { DeviceSource, SourceSink } from "../southbound/DeviceSource.js";
import type { DeviceRegistry } from "./DeviceRegistry.js";
import type { EventLog } from "./EventLog.js";
import {
    BridgeError,
    CommandTimeoutError,
    describeError,
    DeviceNotFoundError,
    DeviceUnreachableError,
    errorCodeOf,
} from "./errors.js";
import type { Log } from "./log.js";
import { TypedEmitter } from "./TypedEmitter.js";
import type {
    BridgeCoreEvents,
    BridgeDevice,
    CommandOrigin,
    DeviceChange,
    DeviceRecord,
    DeviceRuntimeState,
    ExposureChannel,
    SourceDevice,
    SourceDeviceState,
} from "./types.js";

export interface BridgeCoreOptions {
    registry: DeviceRegistry;
    eventLog: EventLog;
    log: Log;
    /** Channels a newly found device is exposed through. */
    defaultExposure: ExposureChannel[];
    /** How long a reachable device gets to confirm a command. */
    commandTimeoutMs?: number;
    /**
     * How long a device that is currently marked unreachable gets. Kept short so that Alexa hears "not responding"
     * quickly instead of waiting for the full retransmission schedule, while still giving a device that just came
     * back a chance.
     */
    unreachableCommandTimeoutMs?: number;
}

export interface CommandMetrics {
    ok: number;
    failed: number;
    /** Duration of the last successful command in milliseconds. */
    lastDurationMs?: number;
    /** Longest successful command in milliseconds. */
    maxDurationMs: number;
}

interface Entry {
    record: DeviceRecord;
    state: DeviceRuntimeState;
    /** True while the owning source can address the device. */
    attached: boolean;
    /**
     * What the source itself last said about reachability. The core also marks a device unreachable on its own
     * after an unanswered command; that guess must not count as evidence that the unit is gone.
     */
    sourceReachable: boolean | undefined;
    /** Tail of this device's command chain; commands for one device never overlap. */
    queue: Promise<unknown>;
    queued: number;
}

/** Commands allowed to wait behind a running one for the same device before new ones are refused. */
const MAX_QUEUED_COMMANDS = 4;

/**
 * The hub between sources and exposers.
 *
 * The core owns the current state of every device, decides which registry record a device reported by a source
 * belongs to, routes commands to the owning source under a deadline, and announces every change to the exposers. It
 * knows nothing about Matter, WeMo or Alexa.
 */
export class BridgeCore {
    readonly events: TypedEmitter<BridgeCoreEvents>;
    readonly #registry: DeviceRegistry;
    readonly #eventLog: EventLog;
    readonly #log: Log;
    readonly #defaultExposure: ExposureChannel[];
    readonly #commandTimeoutMs: number;
    readonly #unreachableCommandTimeoutMs: number;
    readonly #entries = new Map<string, Entry>();
    readonly #sources = new Map<string, DeviceSource>();
    readonly #metrics: CommandMetrics = { ok: 0, failed: 0, maxDurationMs: 0 };

    constructor(options: BridgeCoreOptions) {
        this.#registry = options.registry;
        this.#eventLog = options.eventLog;
        this.#log = options.log;
        this.#defaultExposure = [...options.defaultExposure];
        this.#commandTimeoutMs = options.commandTimeoutMs ?? 8000;
        this.#unreachableCommandTimeoutMs = options.unreachableCommandTimeoutMs ?? 2500;
        this.events = new TypedEmitter<BridgeCoreEvents>((event, error) =>
            this.#log.error(`A listener of "${event}" failed: ${describeError(error)}`),
        );

        // Every known device exists from the first moment, unreachable until its source reports it. Exposers
        // therefore present a complete, stable device list as soon as they start, and Alexa never sees a known
        // device vanish and come back during a restart.
        for (const record of this.#registry.list()) {
            this.#entries.set(record.id, newEntry(record));
        }
    }

    /** Registers a source and returns the sink it must report to. A source kind can be registered once. */
    addSource(source: DeviceSource): SourceSink {
        if (this.#sources.has(source.kind)) {
            throw new BridgeError("conflict", `A source of kind "${source.kind}" is already registered`);
        }
        this.#sources.set(source.kind, source);
        return {
            deviceAvailable: (device, state) => this.#guard(() => this.#deviceAvailable(source.kind, device, state)),
            deviceState: (sourceKey, state) => this.#guard(() => this.#deviceState(source.kind, sourceKey, state)),
            deviceGone: (sourceKey, options) => this.#guard(() => this.#deviceGone(source.kind, sourceKey, options)),
        };
    }

    devices(): BridgeDevice[] {
        return [...this.#entries.values()].map(view);
    }

    device(id: string): BridgeDevice | undefined {
        const entry = this.#entries.get(id);
        return entry === undefined ? undefined : view(entry);
    }

    /** Finds a device by id, name or unambiguous id prefix. Throws {@link DeviceNotFoundError}. */
    resolve(idOrName: string): BridgeDevice {
        const record = this.#registry.resolve(idOrName);
        const entry = record === undefined ? undefined : this.#entries.get(record.id);
        if (entry === undefined) {
            throw new DeviceNotFoundError(idOrName);
        }
        return view(entry);
    }

    /**
     * The devices that sit in the same physical unit as `id`, itself excluded: the other sockets of a power strip,
     * or the other devices behind the same third-party bridge. Unpairing one of them unpairs them all.
     */
    siblings(id: string): BridgeDevice[] {
        const entry = this.#require(id);
        const keys = this.#sources.get(entry.record.source)?.unitOf?.(entry.record.sourceKey) ?? [];
        return keys
            .filter(key => key !== entry.record.sourceKey)
            .map(key => this.#registry.findBySource(entry.record.source, key))
            .flatMap(record => (record === undefined ? [] : [record]))
            .flatMap(record => {
                const sibling = this.#entries.get(record.id);
                return sibling === undefined ? [] : [view(sibling)];
            });
    }

    /** Whether the owning source can currently address the device. */
    isAttached(id: string): boolean {
        return this.#entries.get(id)?.attached ?? false;
    }

    get metrics(): Readonly<CommandMetrics> {
        return { ...this.#metrics };
    }

    /**
     * Switches a device and resolves once the device confirmed the new state.
     *
     * Rejects with a {@link BridgeError} when the device is unknown, unreachable or does not confirm in time. The
     * failure is recorded in the event log. Commands for the same device run one after the other.
     */
    async setOnOff(id: string, on: boolean, origin: CommandOrigin): Promise<void> {
        const entry = this.#entries.get(id);
        if (entry === undefined) {
            throw new DeviceNotFoundError(id);
        }
        if (entry.queued >= MAX_QUEUED_COMMANDS) {
            throw new BridgeError("command-failed", `Too many commands are waiting for device "${entry.record.name}"`);
        }
        entry.queued++;
        const run = entry.queue.then(() => this.#execute(entry, on, origin));
        entry.queue = run.then(
            () => undefined,
            () => undefined,
        );
        try {
            await run;
        } finally {
            entry.queued--;
        }
    }

    /** Inverts a device's state and returns the new state. Fails when the current state is unknown. */
    async toggle(id: string, origin: CommandOrigin): Promise<boolean> {
        const entry = this.#entries.get(id);
        if (entry === undefined) {
            throw new DeviceNotFoundError(id);
        }
        if (entry.state.on === undefined) {
            throw new DeviceUnreachableError(entry.record.name, "its current state is unknown");
        }
        const target = !entry.state.on;
        await this.setOnOff(id, target, origin);
        return target;
    }

    rename(id: string, name: string): BridgeDevice {
        const entry = this.#require(id);
        const before = entry.record.name;
        this.#registry.rename(id, name);
        if (entry.record.name !== before) {
            this.events.emit("deviceUpdated", view(entry), { name: true });
        }
        return view(entry);
    }

    setExposure(id: string, exposure: ExposureChannel[]): BridgeDevice {
        const entry = this.#require(id);
        const before = JSON.stringify(entry.record.exposure);
        this.#registry.setExposure(id, exposure);
        if (JSON.stringify(entry.record.exposure) !== before) {
            this.events.emit("deviceUpdated", view(entry), { exposure: true });
        }
        return view(entry);
    }

    /**
     * Unpairs a device from its source and drops it from the bridge.
     *
     * With `force` the device is dropped even when the source cannot unpair it (device gone or source not running);
     * such a device may need a factory reset before it can be paired again. A device that shares its physical unit
     * with others is only unpaired with `wholeUnit`, because they all go together.
     */
    async forget(id: string, options: { force: boolean; wholeUnit?: boolean }): Promise<void> {
        const entry = this.#require(id);
        const { record } = entry;
        const siblings = this.siblings(id);
        if (siblings.length > 0 && !options.wholeUnit) {
            // Unpairing works on the physical unit. Taking the siblings along silently would make them vanish
            // from Alexa and lose their names.
            throw new BridgeError(
                "conflict",
                `"${record.name}" shares its unit with ${siblings.map(sibling => `"${sibling.record.name}"`).join(", ")}; ` +
                    "unpairing removes them all. Confirm with the whole-unit option, or hide just this one by exposing it on no channel.",
            );
        }
        const source = this.#sources.get(record.source);
        if (source !== undefined) {
            try {
                await source.forget(record.sourceKey, options);
            } catch (error) {
                if (!options.force) {
                    throw error;
                }
                this.#log.warn(`Dropping "${record.name}" although its source could not unpair it: ${describeError(error)}`);
            }
        } else if (!options.force) {
            throw new BridgeError(
                "source-unavailable",
                `The "${record.source}" source that owns "${record.name}" is not running; use force to drop the device anyway`,
            );
        }
        // The source normally reports the device gone itself; this covers sources that did not, and forced removal.
        this.#remove(record.id, "removed on request");
    }

    #require(id: string): Entry {
        const entry = this.#entries.get(id);
        if (entry === undefined) {
            throw new DeviceNotFoundError(id);
        }
        return entry;
    }

    async #execute(entry: Entry, on: boolean, origin: CommandOrigin): Promise<void> {
        const { record, state } = entry;
        // The device may have been removed while this command waited in the queue.
        if (this.#entries.get(record.id) !== entry) {
            throw new DeviceNotFoundError(record.id);
        }
        const source = this.#sources.get(record.source);
        const startedAt = Date.now();
        try {
            if (source === undefined || !entry.attached) {
                throw new DeviceUnreachableError(record.name, "its source has not connected to it");
            }
            const timeoutMs = state.reachable ? this.#commandTimeoutMs : this.#unreachableCommandTimeoutMs;
            const wasReachable = state.reachable;
            const abort = new AbortController();
            await withDeadline(source.setOnOff(record.sourceKey, on, abort.signal), timeoutMs, () => {
                // Withdraw the command: it must neither arrive late nor block the next one.
                abort.abort(new Error("command deadline passed"));
                return wasReachable
                    ? new CommandTimeoutError(record.name, timeoutMs)
                    : new DeviceUnreachableError(record.name, `no answer within ${timeoutMs} ms`);
            });
        } catch (error) {
            this.#metrics.failed++;
            const failure =
                error instanceof BridgeError
                    ? error
                    : new BridgeError("command-failed", `Device "${record.name}" rejected the command: ${describeError(error)}`, {
                          cause: error,
                      });
            state.lastError = failure.message;
            // A device that did not answer is treated as unreachable from now on: Alexa is told right away and the
            // next command fails fast. The source's next sign of life from the device reverses this.
            const unanswered = failure instanceof CommandTimeoutError || failure instanceof DeviceUnreachableError;
            if (unanswered && entry.attached) {
                this.#apply(entry, { reachable: false });
            }
            this.#eventLog.record({
                level: "error",
                type: "command-failed",
                message: `${on ? "ON" : "OFF"} from ${origin} failed after ${Date.now() - startedAt} ms: ${failure.message}`,
                deviceId: record.id,
                deviceName: record.name,
                data: { code: errorCodeOf(failure), origin, on },
            });
            throw failure;
        }

        const durationMs = Date.now() - startedAt;
        this.#metrics.ok++;
        this.#metrics.lastDurationMs = durationMs;
        this.#metrics.maxDurationMs = Math.max(this.#metrics.maxDurationMs, durationMs);
        this.#log.debug(`${record.name}: ${on ? "ON" : "OFF"} from ${origin} confirmed in ${durationMs} ms`);
        // The device confirmed, so the new state is known now; the source's own report will repeat it.
        this.#apply(entry, { on, reachable: true });
    }

    #deviceAvailable(sourceKind: string, device: SourceDevice, reported: SourceDeviceState): void {
        let record = this.#registry.findBySource(sourceKind, device.sourceKey);
        let staleSourceKey: string | undefined;
        if (record === undefined && device.hardwareKey !== undefined) {
            // A known physical unit that comes back under a new source key was reset and paired again. It keeps its
            // record, so Alexa keeps seeing the same device. A record is only taken over when its source says the old
            // pairing is dead; a unit that still answers under the old key, or that merely missed a command, is a
            // second unit claiming the same hardware identity and gets a record of its own.
            const candidates = this.#registry.findByHardwareKey(sourceKind, device.hardwareKey).filter(candidate => {
                const entry = this.#entries.get(candidate.id);
                return entry === undefined || !entry.attached || entry.sourceReachable === false;
            });
            if (candidates.length === 1) {
                record = candidates[0];
                staleSourceKey = record?.sourceKey;
            }
        }
        const rebound = staleSourceKey !== undefined;

        if (record === undefined) {
            record = this.#registry.create(sourceKind, device, this.#defaultExposure);
            const entry = newEntry(record);
            entry.attached = true;
            entry.sourceReachable = reported.reachable;
            entry.state.on = reported.on;
            entry.state.reachable = reported.reachable;
            if (reported.reachable) {
                entry.state.lastSeenAt = Date.now();
            }
            this.#entries.set(record.id, entry);
            this.#eventLog.record({
                level: "info",
                type: "device-added",
                message: `New ${record.kind} from ${sourceKind} (${describeInfo(record)})`,
                deviceId: record.id,
                deviceName: record.name,
            });
            this.events.emit("deviceAdded", view(entry));
            return;
        }

        const infoChanged = this.#registry.rebind(record.id, device);
        let entry = this.#entries.get(record.id);
        if (entry === undefined) {
            entry = newEntry(record);
            this.#entries.set(record.id, entry);
        }
        entry.attached = true;
        entry.sourceReachable = reported.reachable;
        if (rebound) {
            this.#eventLog.record({
                level: "info",
                type: "device-rebound",
                message: "Recognised a newly paired unit as this known device; its identity towards Alexa is unchanged",
                deviceId: record.id,
                deviceName: record.name,
            });
            // The previous pairing of the unit is dead weight the source would keep trying to reach.
            const source = this.#sources.get(sourceKind);
            if (source !== undefined && staleSourceKey !== undefined && staleSourceKey !== device.sourceKey) {
                const stale = staleSourceKey;
                // Only the source's own record is deleted. The unit is never contacted through the old pairing: if
                // the match was wrong, a second unit must not be told to leave.
                source.forget(stale, { force: true, localOnly: true }).catch(error => {
                    this.#log.debug(`Stale pairing ${stale} of "${record?.name}" not removed: ${describeError(error)}`);
                });
            }
        }
        const change = this.#apply(entry, reported, { silent: true });
        if (infoChanged) {
            change.info = true;
        }
        if (Object.keys(change).length > 0) {
            this.events.emit("deviceUpdated", view(entry), change);
        }
    }

    #deviceState(sourceKind: string, sourceKey: string, reported: Partial<SourceDeviceState>): void {
        const record = this.#registry.findBySource(sourceKind, sourceKey);
        const entry = record === undefined ? undefined : this.#entries.get(record.id);
        if (entry === undefined) {
            this.#log.debug(`State report for unknown ${sourceKind} device ${sourceKey} ignored`);
            return;
        }
        if (reported.reachable !== undefined) {
            entry.sourceReachable = reported.reachable;
        }
        this.#apply(entry, reported);
    }

    #deviceGone(sourceKind: string, sourceKey: string, options: { forget: boolean }): void {
        const record = this.#registry.findBySource(sourceKind, sourceKey);
        const entry = record === undefined ? undefined : this.#entries.get(record.id);
        if (record === undefined || entry === undefined) {
            return;
        }
        if (options.forget) {
            this.#remove(record.id, `unpaired from ${sourceKind}`);
            return;
        }
        entry.attached = false;
        entry.sourceReachable = false;
        this.#apply(entry, { reachable: false });
    }

    #remove(id: string, reason: string): void {
        const entry = this.#entries.get(id);
        if (entry === undefined) {
            return;
        }
        this.#entries.delete(id);
        this.#registry.remove(id);
        this.#eventLog.record({
            level: "info",
            type: "device-removed",
            message: `Device removed (${reason})`,
            deviceId: entry.record.id,
            deviceName: entry.record.name,
        });
        this.events.emit("deviceRemoved", view(entry));
    }

    /**
     * Folds a reported state into a device's state, records reachability transitions and, unless `silent`, announces
     * what changed. Returns the change.
     */
    #apply(entry: Entry, reported: Partial<SourceDeviceState>, options?: { silent?: boolean }): DeviceChange {
        const { record, state } = entry;
        const change: DeviceChange = {};
        const now = Date.now();

        if (reported.reachable !== undefined) {
            if (reported.reachable) {
                state.lastSeenAt = now;
            }
            if (reported.reachable !== state.reachable) {
                state.reachable = reported.reachable;
                change.reachable = true;
                if (reported.reachable) {
                    state.lastError = undefined;
                    this.#eventLog.record({
                        level: "info",
                        type: "device-reachable",
                        message: "Device is reachable again",
                        deviceId: record.id,
                        deviceName: record.name,
                    });
                } else {
                    this.#eventLog.record({
                        level: "warn",
                        type: "device-unreachable",
                        message: "Device stopped answering; the bridge keeps trying to reconnect",
                        deviceId: record.id,
                        deviceName: record.name,
                    });
                }
            }
        }

        if (reported.on !== undefined && reported.on !== state.on) {
            state.on = reported.on;
            state.lastChangeAt = now;
            change.on = true;
        }

        if (!options?.silent && Object.keys(change).length > 0) {
            this.events.emit("deviceUpdated", view(entry), change);
        }
        return change;
    }

    /** Keeps a failure inside the core from propagating into the source that reported. */
    #guard(action: () => void): void {
        try {
            action();
        } catch (error) {
            this.#log.error(`Handling a source report failed: ${describeError(error)}`);
        }
    }
}

function newEntry(record: DeviceRecord): Entry {
    return {
        record,
        state: { on: undefined, reachable: false },
        attached: false,
        sourceReachable: undefined,
        queue: Promise.resolve(),
        queued: 0,
    };
}

function view(entry: Entry): BridgeDevice {
    return { record: entry.record, state: entry.state };
}

function describeInfo(record: DeviceRecord): string {
    const parts = [record.info.vendorName, record.info.productName].filter(part => part !== undefined && part.length > 0);
    return parts.length > 0 ? parts.join(" ") : "no product information";
}

/** Rejects with the error from `onTimeout` when `promise` has not settled after `timeoutMs`. */
export function withDeadline<T>(promise: Promise<T>, timeoutMs: number, onTimeout: () => Error): Promise<T> {
    return new Promise<T>((resolve, reject) => {
        const timer = setTimeout(() => reject(onTimeout()), timeoutMs);
        promise.then(
            value => {
                clearTimeout(timer);
                resolve(value);
            },
            error => {
                clearTimeout(timer);
                reject(error);
            },
        );
    });
}
