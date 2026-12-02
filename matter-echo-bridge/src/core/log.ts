import { Logger } from "@matter/main";

/**
 * Logging facade for the bridge's own modules.
 *
 * Output goes through the matter.js logger so that the bridge and the Matter stack write one stream with one format
 * and one level setting. Messages must never contain secrets: no pairing codes, passcodes, network credentials or
 * tokens.
 */
export interface Log {
    debug(message: string, ...details: unknown[]): void;
    info(message: string, ...details: unknown[]): void;
    warn(message: string, ...details: unknown[]): void;
    error(message: string, ...details: unknown[]): void;
}

export type LogLevelName = "debug" | "info" | "notice" | "warn" | "error" | "fatal";

/** Creates a log for one module. `facility` is prefixed so bridge messages are easy to tell from matter.js ones. */
export function createLog(facility: string): Log {
    const logger = Logger.get(`MEB:${facility}`);
    return {
        debug: (message, ...details) => logger.debug(message, ...details),
        info: (message, ...details) => logger.info(message, ...details),
        warn: (message, ...details) => logger.warn(message, ...details),
        error: (message, ...details) => logger.error(message, ...details),
    };
}

/**
 * Applies the configured log levels.
 *
 * `bridgeLevel` is for the bridge's own facilities, `matterLevel` for the Matter stack, which is very chatty below
 * "notice". Decrypted message payloads are never logged: at debug level they would put network credentials and keys
 * into the log.
 */
export function configureLogging(options: {
    bridgeLevel: LogLevelName;
    matterLevel: LogLevelName;
    format?: "plain" | "ansi";
}): void {
    Logger.logPayloads = false;
    Logger.redactSecrets = true;
    Logger.level = options.matterLevel;
    if (options.format !== undefined) {
        Logger.format = options.format;
    }
    const facilityLevels: Record<string, string> = {};
    for (const facility of BRIDGE_FACILITIES) {
        facilityLevels[`MEB:${facility}`] = options.bridgeLevel;
    }
    Logger.facilityLevels = facilityLevels;
}

/** Every facility name passed to {@link createLog}; needed because matter.js sets levels per facility name. */
export const BRIDGE_FACILITIES = [
    "App",
    "Core",
    "Registry",
    "Events",
    "MatterSource",
    "VirtualSource",
    "MatterBridge",
    "Hue",
    "Ssdp",
    "Admin",
    "Diagnostics",
    "Sim",
    "Cli",
] as const;

export type BridgeFacility = (typeof BRIDGE_FACILITIES)[number];
