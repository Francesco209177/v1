import { homedir } from "node:os";
import { isAbsolute, join, resolve } from "node:path";
import { BridgeError, describeError } from "./errors.js";
import { readJsonFile } from "./fsutil.js";
import type { LogLevelName } from "./log.js";
import type { ExposureChannel } from "./types.js";

export interface BridgeConfig {
    /** Directory for the registry, the event log, the admin socket and the Matter storage. Owner-only access. */
    dataDir: string;
    logging: {
        /** Level of the bridge's own messages. */
        level: LogLevelName;
        /** Level of the Matter stack's messages. */
        matterLevel: LogLevelName;
    };
    network: {
        /** Restrict mDNS and Matter to one interface, e.g. "eth0". Unset uses every interface. */
        interface?: string;
        /** Use IPv4 in addition to IPv6 for Matter. */
        ipv4: boolean;
    };
    /** The bridge's own Matter controller, which talks to the plugs. */
    controller: {
        enabled: boolean;
        port: number;
        fabricLabel: string;
        /**
         * Longest interval in seconds at which a plug must report even when nothing changed. Matter declares a silent
         * device lost only after this interval plus about 40 seconds of retransmissions, so a lower value detects a
         * vanished plug sooner at the cost of a little more traffic. 0 lets matter.js choose per device.
         */
        subscribeMaxIntervalSeconds: number;
        /** Use Bluetooth LE for commissioning. Needs the optional `@matter/nodejs-ble` package. */
        ble: boolean;
        /** How long to wait at startup for paired plugs to connect before the devices are shown to Alexa. */
        startupSettleSeconds: number;
    };
    commands: {
        timeoutMs: number;
        unreachableTimeoutMs: number;
    };
    /** The Matter bridge Alexa pairs with. */
    matterBridge: {
        enabled: boolean;
        port: number;
        name: string;
        vendorName: string;
        productName: string;
        vendorId: number;
        productId: number;
    };
    /** Emulation of a Philips Hue bridge, the fallback when Alexa cannot use the Matter bridge. */
    hue: {
        enabled: boolean;
        /** TCP port of the Hue API. Echo devices only talk to port 80. */
        port: number;
        /** Address to listen on. Unset listens on all IPv4 addresses. */
        bindAddress?: string;
        /** Address announced to Alexa. Unset uses the first non-internal IPv4 address. */
        advertiseAddress?: string;
        /** Require the link window (`meb hue link`) before a new client may register. */
        requireLinkButton: boolean;
        /** IP addresses allowed to use the Hue API. Empty allows every address of the local network. */
        allowedClients: string[];
    };
    admin: {
        /** Unix socket of the admin API. Relative paths are inside `dataDir`. */
        socketPath: string;
    };
    devices: {
        /** Channels a newly found device is exposed through. */
        defaultExposure: ExposureChannel[];
    };
    /** Built-in test devices, see `VirtualSource`. */
    virtualDevices: Array<{ id: string; name: string }>;
}

export const DEFAULT_CONFIG: BridgeConfig = {
    dataDir: defaultDataDir(),
    logging: { level: "info", matterLevel: "notice" },
    network: { ipv4: true },
    controller: {
        enabled: true,
        port: 5541,
        fabricLabel: "Matter Echo Bridge",
        subscribeMaxIntervalSeconds: 30,
        ble: false,
        startupSettleSeconds: 8,
    },
    commands: { timeoutMs: 8000, unreachableTimeoutMs: 2500 },
    matterBridge: {
        enabled: true,
        port: 5540,
        name: "Matter Echo Bridge",
        vendorName: "Matter Echo Bridge",
        productName: "Matter Echo Bridge",
        vendorId: 0xfff1,
        productId: 0x8000,
    },
    hue: {
        enabled: false,
        port: 80,
        requireLinkButton: true,
        allowedClients: [],
    },
    admin: { socketPath: "admin.sock" },
    devices: { defaultExposure: ["matter"] },
    virtualDevices: [],
};

export function defaultDataDir(): string {
    const fromEnv = process.env.MEB_DATA_DIR;
    return fromEnv !== undefined && fromEnv.length > 0 ? resolve(fromEnv) : join(homedir(), ".matter-echo-bridge");
}

/** The admin socket path of a configuration, resolved against its data directory. */
export function adminSocketPath(config: Pick<BridgeConfig, "dataDir" | "admin">): string {
    const path = config.admin.socketPath;
    return isAbsolute(path) ? path : join(config.dataDir, path);
}

/**
 * Loads the configuration.
 *
 * Settings come from the defaults, overlaid by the JSON file. The file is `path` when given, otherwise
 * `config.json` in the data directory if it exists. Every problem in the file is reported at once in a single
 * `config-invalid` error; an unknown key is a problem, because a mistyped setting would otherwise be ignored
 * silently.
 */
export async function loadConfig(options?: { path?: string; dataDir?: string }): Promise<BridgeConfig> {
    const dataDir = options?.dataDir !== undefined ? resolve(options.dataDir) : defaultDataDir();
    const path = options?.path !== undefined ? resolve(options.path) : join(dataDir, "config.json");
    let raw: unknown;
    try {
        raw = await readJsonFile<unknown>(path);
    } catch (error) {
        throw new BridgeError("config-invalid", `Configuration file ${path} cannot be read: ${describeError(error)}`, {
            cause: error,
        });
    }
    if (raw === undefined) {
        if (options?.path !== undefined) {
            throw new BridgeError("config-invalid", `Configuration file ${path} does not exist`);
        }
        raw = {};
    }
    const overlay = options?.dataDir !== undefined ? { ...(raw as object), dataDir } : raw;
    return buildConfig(overlay, { ...DEFAULT_CONFIG, dataDir });
}

/** Overlays `raw` on `defaults` and validates the result. Throws a `config-invalid` error listing every problem. */
export function buildConfig(raw: unknown, defaults: BridgeConfig = DEFAULT_CONFIG): BridgeConfig {
    const problems: string[] = [];
    if (raw === null || typeof raw !== "object" || Array.isArray(raw)) {
        throw new BridgeError("config-invalid", "The configuration must be a JSON object");
    }
    const merged = merge(defaults, raw as Record<string, unknown>, "", problems) as BridgeConfig;
    merged.dataDir = resolve(merged.dataDir);
    validate(merged, problems);
    if (problems.length > 0) {
        throw new BridgeError("config-invalid", `Invalid configuration:\n- ${problems.join("\n- ")}`);
    }
    return merged;
}

/** Settings that are valid but probably not what the user wants. */
export function configWarnings(config: BridgeConfig): string[] {
    const warnings: string[] = [];
    if (config.matterBridge.enabled && config.matterBridge.port !== 5540) {
        warnings.push(
            `matterBridge.port is ${config.matterBridge.port}: Alexa only discovers Matter devices on port 5540`,
        );
    }
    if (config.hue.enabled && config.hue.port !== 80) {
        warnings.push(`hue.port is ${config.hue.port}: current Echo devices only talk to a Hue bridge on port 80`);
    }
    const exposure = config.devices.defaultExposure;
    if (exposure.includes("matter") && exposure.includes("hue")) {
        warnings.push(
            "devices.defaultExposure lists both matter and hue: Alexa will show every device twice if both paths are discovered",
        );
    }
    if (exposure.includes("matter") && !config.matterBridge.enabled) {
        warnings.push("devices.defaultExposure includes matter but matterBridge.enabled is false");
    }
    if (exposure.includes("hue") && !config.hue.enabled) {
        warnings.push("devices.defaultExposure includes hue but hue.enabled is false");
    }
    if (config.hue.enabled && !config.hue.requireLinkButton && config.hue.allowedClients.length === 0) {
        warnings.push(
            "hue.requireLinkButton is false and hue.allowedClients is empty: every device on the local network can switch the plugs",
        );
    }
    if (!config.controller.enabled && config.virtualDevices.length === 0) {
        warnings.push("controller.enabled is false and no virtual devices are configured: the bridge has nothing to expose");
    }
    return warnings;
}

const LOG_LEVELS: readonly string[] = ["debug", "info", "notice", "warn", "error", "fatal"];
const CHANNELS: readonly string[] = ["matter", "hue"];

/** Keys that may be absent from the defaults but are valid in a configuration file. */
const OPTIONAL_KEYS: Record<string, "string" | "number"> = {
    "network.interface": "string",
    "hue.bindAddress": "string",
    "hue.advertiseAddress": "string",
};

function merge(defaults: unknown, raw: Record<string, unknown>, path: string, problems: string[]): unknown {
    const base = defaults as Record<string, unknown>;
    const result: Record<string, unknown> = { ...base };
    for (const [key, value] of Object.entries(raw)) {
        const keyPath = path === "" ? key : `${path}.${key}`;
        if (key.startsWith("//") || key === "$schema") {
            continue;
        }
        const optionalType = OPTIONAL_KEYS[keyPath];
        if (!(key in base) && optionalType === undefined) {
            problems.push(`${keyPath}: unknown setting`);
            continue;
        }
        const expected = base[key];
        if (optionalType !== undefined && !(key in base)) {
            if (typeof value !== optionalType) {
                problems.push(`${keyPath}: must be a ${optionalType}`);
            } else {
                result[key] = value;
            }
        } else if (Array.isArray(expected)) {
            if (!Array.isArray(value)) {
                problems.push(`${keyPath}: must be a list`);
            } else {
                result[key] = value;
            }
        } else if (expected !== null && typeof expected === "object") {
            if (value === null || typeof value !== "object" || Array.isArray(value)) {
                problems.push(`${keyPath}: must be an object`);
            } else {
                result[key] = merge(expected, value as Record<string, unknown>, keyPath, problems);
            }
        } else if (typeof value !== typeof expected) {
            problems.push(`${keyPath}: must be a ${typeof expected}`);
        } else {
            result[key] = value;
        }
    }
    return result;
}

function validate(config: BridgeConfig, problems: string[]): void {
    const port = (value: number, path: string) => {
        if (!Number.isInteger(value) || value < 1 || value > 65535) {
            problems.push(`${path}: must be a port number between 1 and 65535`);
        }
    };
    const text = (value: string, path: string, max: number) => {
        if (value.trim().length === 0 || value.length > max) {
            problems.push(`${path}: must be 1 to ${max} characters long`);
        }
    };
    const range = (value: number, path: string, min: number, max: number) => {
        if (!Number.isFinite(value) || value < min || value > max) {
            problems.push(`${path}: must be between ${min} and ${max}`);
        }
    };

    if (config.dataDir.trim().length === 0) {
        problems.push("dataDir: must not be empty");
    }
    if (!LOG_LEVELS.includes(config.logging.level)) {
        problems.push(`logging.level: must be one of ${LOG_LEVELS.join(", ")}`);
    }
    if (!LOG_LEVELS.includes(config.logging.matterLevel)) {
        problems.push(`logging.matterLevel: must be one of ${LOG_LEVELS.join(", ")}`);
    }

    port(config.controller.port, "controller.port");
    text(config.controller.fabricLabel, "controller.fabricLabel", 32);
    range(config.controller.startupSettleSeconds, "controller.startupSettleSeconds", 0, 120);
    range(config.controller.subscribeMaxIntervalSeconds, "controller.subscribeMaxIntervalSeconds", 0, 3600);

    range(config.commands.timeoutMs, "commands.timeoutMs", 500, 60000);
    range(config.commands.unreachableTimeoutMs, "commands.unreachableTimeoutMs", 200, 60000);

    port(config.matterBridge.port, "matterBridge.port");
    text(config.matterBridge.name, "matterBridge.name", 32);
    text(config.matterBridge.vendorName, "matterBridge.vendorName", 32);
    text(config.matterBridge.productName, "matterBridge.productName", 32);
    if (!Number.isInteger(config.matterBridge.vendorId) || config.matterBridge.vendorId < 0xfff1 || config.matterBridge.vendorId > 0xfff4) {
        // A real vendor id belongs to a certified product of that vendor; an uncertified bridge must not claim one.
        problems.push("matterBridge.vendorId: must be one of the Matter test vendor ids 65521 to 65524 (0xFFF1 to 0xFFF4)");
    }
    range(config.matterBridge.productId, "matterBridge.productId", 1, 0xffff);
    if (config.controller.enabled && config.matterBridge.enabled && config.controller.port === config.matterBridge.port) {
        problems.push("controller.port and matterBridge.port must differ");
    }

    port(config.hue.port, "hue.port");
    for (const [index, client] of config.hue.allowedClients.entries()) {
        if (typeof client !== "string" || !/^\d{1,3}(\.\d{1,3}){3}$/.test(client)) {
            problems.push(`hue.allowedClients[${index}]: must be an IPv4 address`);
        }
    }
    for (const key of ["bindAddress", "advertiseAddress"] as const) {
        const value = config.hue[key];
        if (value !== undefined && !/^\d{1,3}(\.\d{1,3}){3}$/.test(value)) {
            problems.push(`hue.${key}: must be an IPv4 address`);
        }
    }

    if (config.admin.socketPath.trim().length === 0) {
        problems.push("admin.socketPath: must not be empty");
    }

    for (const [index, channel] of config.devices.defaultExposure.entries()) {
        if (!CHANNELS.includes(channel)) {
            problems.push(`devices.defaultExposure[${index}]: must be "matter" or "hue"`);
        }
    }

    const seen = new Set<string>();
    for (const [index, device] of config.virtualDevices.entries()) {
        if (device === null || typeof device !== "object" || typeof device.id !== "string" || typeof device.name !== "string") {
            problems.push(`virtualDevices[${index}]: must be an object with the strings "id" and "name"`);
            continue;
        }
        if (!/^[A-Za-z0-9_-]{1,32}$/.test(device.id)) {
            problems.push(`virtualDevices[${index}].id: use 1 to 32 letters, digits, "-" or "_"`);
        }
        if (seen.has(device.id)) {
            problems.push(`virtualDevices[${index}].id: "${device.id}" is used twice`);
        }
        seen.add(device.id);
        text(device.name, `virtualDevices[${index}].name`, 32);
    }
}
