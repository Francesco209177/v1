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
        /**
         * Announce and discover over mDNS on one interface only, e.g. "eth0". Unset uses every interface. This does
         * not close the Matter ports on the other interfaces; use the host firewall for that.
         */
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
    /**
     * Emulation of Belkin WeMo sockets, the local fallback for an Echo that cannot use the Matter bridge. The
     * protocol has no authentication, so it is off unless enabled here.
     */
    wemo: {
        enabled: boolean;
        /** A device listens on this TCP port plus its slot number. */
        basePort: number;
        /** IPv4 address to listen on and to announce to Alexa. Unset uses the first non-internal IPv4 address. */
        address?: string;
        /** UDP port of the SSDP responder. Alexa only searches on 1900. */
        ssdpPort: number;
        /** IPv4 addresses allowed to use the emulated sockets. Empty allows every private address. */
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
    wemo: {
        enabled: false,
        basePort: 49900,
        ssdpPort: 1900,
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
    const exposure = config.devices.defaultExposure;
    if (exposure.includes("matter") && exposure.includes("wemo")) {
        warnings.push(
            "devices.defaultExposure lists both matter and wemo: Alexa will show every device twice if both paths are discovered",
        );
    }
    if (exposure.includes("matter") && !config.matterBridge.enabled) {
        warnings.push("devices.defaultExposure includes matter but matterBridge.enabled is false");
    }
    if (exposure.includes("wemo") && !config.wemo.enabled) {
        warnings.push("devices.defaultExposure includes wemo but wemo.enabled is false");
    }
    if (config.wemo.enabled && config.wemo.ssdpPort !== 1900) {
        warnings.push(`wemo.ssdpPort is ${config.wemo.ssdpPort}: Alexa only searches for WeMo devices on UDP port 1900`);
    }
    if (config.wemo.enabled && config.wemo.allowedClients.length === 0) {
        warnings.push(
            "wemo.enabled is true and wemo.allowedClients is empty: every device on the local network can switch the exposed plugs; list the IP addresses of your Echo devices",
        );
    }
    if (!config.controller.enabled && config.virtualDevices.length === 0) {
        warnings.push("controller.enabled is false and no virtual devices are configured: the bridge has nothing to expose");
    }
    return warnings;
}

const LOG_LEVELS: readonly string[] = ["debug", "info", "notice", "warn", "error", "fatal"];
const CHANNELS: readonly string[] = ["matter", "wemo"];

/** Keys that may be absent from the defaults but are valid in a configuration file. */
const OPTIONAL_KEYS: Record<string, "string" | "number"> = {
    "network.interface": "string",
    "wemo.address": "string",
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

    if (!Number.isInteger(config.wemo.basePort) || config.wemo.basePort < 1024 || config.wemo.basePort > 64000) {
        problems.push("wemo.basePort: must be a port number between 1024 and 64000");
    }
    port(config.wemo.ssdpPort, "wemo.ssdpPort");
    for (const [index, client] of config.wemo.allowedClients.entries()) {
        if (typeof client !== "string" || !isIpv4(client)) {
            problems.push(`wemo.allowedClients[${index}]: must be an IPv4 address`);
        }
    }
    if (config.wemo.address !== undefined && !isIpv4(config.wemo.address)) {
        problems.push("wemo.address: must be an IPv4 address");
    }

    if (config.admin.socketPath.trim().length === 0) {
        problems.push("admin.socketPath: must not be empty");
    }

    for (const [index, channel] of config.devices.defaultExposure.entries()) {
        if (!CHANNELS.includes(channel)) {
            problems.push(`devices.defaultExposure[${index}]: must be "matter" or "wemo"`);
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

function isIpv4(value: string): boolean {
    const parts = value.split(".");
    return parts.length === 4 && parts.every(part => /^\d{1,3}$/.test(part) && Number(part) <= 255);
}
