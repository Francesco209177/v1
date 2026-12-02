import { appendFile, rename, stat } from "node:fs/promises";
import { dirname } from "node:path";
import { describeError } from "./errors.js";
import { ensurePrivateDir } from "./fsutil.js";
import type { Log } from "./log.js";

export type BridgeEventLevel = "info" | "warn" | "error";

/**
 * Something worth keeping for later diagnosis: a device that stopped answering, a command that failed, a pairing.
 * Routine successful commands are not events.
 */
export interface BridgeEvent {
    /** ISO 8601 timestamp. */
    ts: string;
    level: BridgeEventLevel;
    /** Stable machine-readable kind, e.g. "device-unreachable" or "command-failed". */
    type: string;
    message: string;
    deviceId?: string;
    deviceName?: string;
    /** Small structured details. Never secrets. */
    data?: Record<string, string | number | boolean | undefined>;
}

export interface EventLogOptions {
    /** JSON-lines file to append to. Without it events are kept in memory only. */
    file?: string;
    /** How many events to keep in memory. */
    capacity?: number;
    /** Size at which the file is rotated to `<file>.1`. */
    maxFileBytes?: number;
    log: Log;
}

/**
 * The bridge's record of errors and communication problems.
 *
 * Events are kept in a bounded in-memory buffer for the admin API and appended to a JSON-lines file that is rotated
 * once. Recording never throws and never blocks the caller: a file that cannot be written is reported once and the
 * in-memory buffer keeps working.
 */
export class EventLog {
    readonly #buffer: BridgeEvent[] = [];
    readonly #capacity: number;
    readonly #file: string | undefined;
    readonly #maxFileBytes: number;
    readonly #log: Log;
    #queue: Promise<void> = Promise.resolve();
    #fileBytes: number | undefined;
    #fileBroken = false;
    #counts: Record<BridgeEventLevel, number> = { info: 0, warn: 0, error: 0 };

    constructor(options: EventLogOptions) {
        this.#capacity = Math.max(1, options.capacity ?? 500);
        this.#file = options.file;
        this.#maxFileBytes = Math.max(1024, options.maxFileBytes ?? 1024 * 1024);
        this.#log = options.log;
    }

    record(event: Omit<BridgeEvent, "ts">): void {
        const entry: BridgeEvent = { ts: new Date().toISOString(), ...event };
        this.#buffer.push(entry);
        if (this.#buffer.length > this.#capacity) {
            this.#buffer.splice(0, this.#buffer.length - this.#capacity);
        }
        this.#counts[entry.level]++;

        const subject = entry.deviceName !== undefined ? ` [${entry.deviceName}]` : "";
        const line = `${entry.type}${subject}: ${entry.message}`;
        if (entry.level === "error") {
            this.#log.error(line);
        } else if (entry.level === "warn") {
            this.#log.warn(line);
        } else {
            this.#log.info(line);
        }

        if (this.#file !== undefined && !this.#fileBroken) {
            const file = this.#file;
            this.#queue = this.#queue.then(() => this.#append(file, entry));
        }
    }

    /** The most recent events, oldest first. */
    recent(options?: { limit?: number; level?: BridgeEventLevel; deviceId?: string }): BridgeEvent[] {
        let events = this.#buffer;
        if (options?.level !== undefined) {
            const minimum = LEVEL_ORDER[options.level];
            events = events.filter(event => LEVEL_ORDER[event.level] >= minimum);
        }
        if (options?.deviceId !== undefined) {
            events = events.filter(event => event.deviceId === options.deviceId);
        }
        const limit = options?.limit ?? events.length;
        return events.slice(Math.max(0, events.length - limit));
    }

    /** Number of events recorded per level since the bridge started. */
    get counts(): Readonly<Record<BridgeEventLevel, number>> {
        return { ...this.#counts };
    }

    /** Resolves once every event recorded so far has reached the file. */
    async flush(): Promise<void> {
        await this.#queue;
    }

    async #append(file: string, entry: BridgeEvent): Promise<void> {
        try {
            if (this.#fileBytes === undefined) {
                await ensurePrivateDir(dirname(file));
                try {
                    this.#fileBytes = (await stat(file)).size;
                } catch {
                    this.#fileBytes = 0;
                }
            }
            const line = `${JSON.stringify(entry)}\n`;
            if (this.#fileBytes > 0 && this.#fileBytes + line.length > this.#maxFileBytes) {
                await rename(file, `${file}.1`);
                this.#fileBytes = 0;
            }
            await appendFile(file, line, { encoding: "utf8", mode: 0o600 });
            this.#fileBytes += Buffer.byteLength(line);
        } catch (error) {
            this.#fileBroken = true;
            this.#log.error(`Event log file ${file} cannot be written, keeping events in memory only: ${describeError(error)}`);
        }
    }
}

const LEVEL_ORDER: Record<BridgeEventLevel, number> = { info: 0, warn: 1, error: 2 };
