import { randomBytes } from "node:crypto";
import { BridgeError, describeError } from "./errors.js";
import { readJsonFile, writeFileAtomic } from "./fsutil.js";
import type { Log } from "./log.js";
import type { DeviceRecord, ExposureChannel, SourceDevice } from "./types.js";

interface RegistryFile {
    version: 1;
    nextHueId: number;
    devices: DeviceRecord[];
}

/** Longest device name the bridge accepts. Matter limits NodeLabel to 32 characters. */
export const MAX_DEVICE_NAME_LENGTH = 32;

/**
 * The persisted list of bridged devices.
 *
 * The registry is what keeps identities stable: a device keeps its id, its name and its Hue light number across
 * restarts and across a new pairing of the same physical unit, so Alexa never sees a duplicate. Changes are written
 * to disk shortly after they happen; {@link flush} forces the write.
 */
export class DeviceRegistry {
    readonly #file: string | undefined;
    readonly #log: Log;
    readonly #devices = new Map<string, DeviceRecord>();
    #nextHueId = 1;
    #dirty = false;
    #writeTimer: NodeJS.Timeout | undefined;
    #writing: Promise<void> = Promise.resolve();

    private constructor(file: string | undefined, log: Log) {
        this.#file = file;
        this.#log = log;
    }

    /**
     * Loads the registry from `file`, or starts empty when the file does not exist. Without a file the registry lives
     * in memory only.
     *
     * A file that exists but cannot be understood is an error rather than a reason to start empty: starting empty
     * would give every device a new identity and duplicate them all in Alexa.
     */
    static async load(file: string | undefined, log: Log): Promise<DeviceRegistry> {
        const registry = new DeviceRegistry(file, log);
        if (file === undefined) {
            return registry;
        }
        let data: RegistryFile | undefined;
        try {
            data = await readJsonFile<RegistryFile>(file);
        } catch (error) {
            throw new BridgeError(
                "config-invalid",
                `Device registry ${file} cannot be read (${describeError(error)}). Restore it from a backup or move it away to start with an empty registry.`,
                { cause: error },
            );
        }
        if (data === undefined) {
            return registry;
        }
        if (data.version !== 1 || !Array.isArray(data.devices)) {
            throw new BridgeError("config-invalid", `Device registry ${file} has an unsupported format`);
        }
        for (const record of data.devices) {
            if (typeof record?.id !== "string" || typeof record.sourceKey !== "string" || typeof record.name !== "string") {
                throw new BridgeError("config-invalid", `Device registry ${file} contains an invalid entry`);
            }
            registry.#devices.set(record.id, {
                ...record,
                exposure: Array.isArray(record.exposure) ? record.exposure : [],
                info: record.info ?? {},
            });
        }
        const highestHueId = Math.max(0, ...data.devices.map(record => record.hueId ?? 0));
        registry.#nextHueId = Math.max(data.nextHueId ?? 1, highestHueId + 1);
        return registry;
    }

    list(): DeviceRecord[] {
        return [...this.#devices.values()];
    }

    get(id: string): DeviceRecord | undefined {
        return this.#devices.get(id);
    }

    findBySource(source: string, sourceKey: string): DeviceRecord | undefined {
        for (const record of this.#devices.values()) {
            if (record.source === source && record.sourceKey === sourceKey) {
                return record;
            }
        }
        return undefined;
    }

    findByHardwareKey(source: string, hardwareKey: string): DeviceRecord[] {
        return this.list().filter(record => record.source === source && record.hardwareKey === hardwareKey);
    }

    /**
     * Finds a device by id, by name (ignoring case) or by an unambiguous id prefix. Returns `undefined` when nothing
     * or more than one device matches.
     */
    resolve(idOrName: string): DeviceRecord | undefined {
        const wanted = idOrName.trim();
        const byId = this.#devices.get(wanted);
        if (byId !== undefined) {
            return byId;
        }
        const lower = wanted.toLowerCase();
        const byName = this.list().filter(record => record.name.toLowerCase() === lower);
        if (byName.length === 1) {
            return byName[0];
        }
        if (byName.length > 1 || wanted.length < 3) {
            return undefined;
        }
        const byPrefix = this.list().filter(record => record.id.startsWith(wanted));
        return byPrefix.length === 1 ? byPrefix[0] : undefined;
    }

    /** Adds a device the registry has not seen before. The name is made unique among the known devices. */
    create(source: string, device: SourceDevice, exposure: ExposureChannel[], name?: string): DeviceRecord {
        const record: DeviceRecord = {
            id: this.#newId(),
            source,
            sourceKey: device.sourceKey,
            hardwareKey: device.hardwareKey,
            name: this.#uniqueName(sanitizeName(name ?? device.suggestedName), undefined),
            kind: device.kind,
            exposure: [...exposure],
            hueId: this.#nextHueId++,
            createdAt: new Date().toISOString(),
            info: { ...device.info },
        };
        this.#devices.set(record.id, record);
        this.#changed();
        return record;
    }

    /**
     * Points an existing record at what the source currently reports: a new source key after a new pairing, and
     * refreshed descriptive data. Returns whether anything changed.
     */
    rebind(id: string, device: SourceDevice): boolean {
        const record = this.#require(id);
        const before = JSON.stringify([record.sourceKey, record.hardwareKey, record.kind, record.info]);
        record.sourceKey = device.sourceKey;
        if (device.hardwareKey !== undefined) {
            record.hardwareKey = device.hardwareKey;
        }
        record.kind = device.kind;
        record.info = { ...record.info, ...withoutUndefined(device.info) };
        const changed = before !== JSON.stringify([record.sourceKey, record.hardwareKey, record.kind, record.info]);
        if (changed) {
            this.#changed();
        }
        return changed;
    }

    /** Renames a device. Throws when the name is empty or another device already has it. */
    rename(id: string, name: string): DeviceRecord {
        const record = this.#require(id);
        const clean = sanitizeName(name);
        if (clean.length === 0) {
            throw new BridgeError("bad-request", "A device name must not be empty");
        }
        const taken = this.list().some(other => other.id !== id && other.name.toLowerCase() === clean.toLowerCase());
        if (taken) {
            throw new BridgeError("conflict", `Another device is already named "${clean}"`);
        }
        if (record.name !== clean) {
            record.name = clean;
            this.#changed();
        }
        return record;
    }

    setExposure(id: string, exposure: ExposureChannel[]): DeviceRecord {
        const record = this.#require(id);
        const unique = [...new Set(exposure)];
        if (JSON.stringify(unique) !== JSON.stringify(record.exposure)) {
            record.exposure = unique;
            this.#changed();
        }
        return record;
    }

    remove(id: string): DeviceRecord | undefined {
        const record = this.#devices.get(id);
        if (record !== undefined) {
            this.#devices.delete(id);
            this.#changed();
        }
        return record;
    }

    /** Writes pending changes to disk now. */
    async flush(): Promise<void> {
        if (this.#writeTimer !== undefined) {
            clearTimeout(this.#writeTimer);
            this.#writeTimer = undefined;
        }
        if (this.#dirty) {
            this.#startWrite();
        }
        await this.#writing;
    }

    #require(id: string): DeviceRecord {
        const record = this.#devices.get(id);
        if (record === undefined) {
            throw new BridgeError("device-not-found", `No device with id "${id}"`);
        }
        return record;
    }

    #newId(): string {
        for (;;) {
            const id = `d${randomBytes(4).toString("hex")}`;
            if (!this.#devices.has(id)) {
                return id;
            }
        }
    }

    #uniqueName(base: string, ownId: string | undefined): string {
        const fallback = base.length > 0 ? base : "Presa";
        const taken = new Set(
            this.list()
                .filter(record => record.id !== ownId)
                .map(record => record.name.toLowerCase()),
        );
        if (!taken.has(fallback.toLowerCase())) {
            return fallback;
        }
        for (let n = 2; ; n++) {
            const suffix = ` ${n}`;
            const candidate = `${fallback.slice(0, MAX_DEVICE_NAME_LENGTH - suffix.length)}${suffix}`;
            if (!taken.has(candidate.toLowerCase())) {
                return candidate;
            }
        }
    }

    #changed(): void {
        this.#dirty = true;
        if (this.#file === undefined || this.#writeTimer !== undefined) {
            return;
        }
        this.#writeTimer = setTimeout(() => {
            this.#writeTimer = undefined;
            this.#startWrite();
        }, 200);
        this.#writeTimer.unref();
    }

    #startWrite(): void {
        const file = this.#file;
        if (file === undefined) {
            this.#dirty = false;
            return;
        }
        this.#dirty = false;
        const content: RegistryFile = { version: 1, nextHueId: this.#nextHueId, devices: this.list() };
        const text = `${JSON.stringify(content, undefined, 2)}\n`;
        this.#writing = this.#writing
            .then(() => writeFileAtomic(file, text))
            .catch(error => {
                this.#dirty = true;
                this.#log.error(`Device registry could not be saved to ${file}: ${describeError(error)}`);
            });
    }
}

/** Trims, collapses whitespace, drops control characters and limits the length of a device name. */
export function sanitizeName(name: string): string {
    return name
        .replace(/[\u0000-\u001f\u007f]/g, " ")
        .replace(/\s+/g, " ")
        .trim()
        .slice(0, MAX_DEVICE_NAME_LENGTH)
        .trim();
}

function withoutUndefined<T extends object>(value: T): Partial<T> {
    return Object.fromEntries(Object.entries(value).filter(([, v]) => v !== undefined)) as Partial<T>;
}
