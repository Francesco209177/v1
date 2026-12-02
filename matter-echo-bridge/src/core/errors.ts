/**
 * Errors the bridge raises on purpose. Each carries a stable {@link BridgeError.code} that the admin API reports and
 * that northbound exposers map to their own protocol's status.
 */
export type BridgeErrorCode =
    | "config-invalid"
    | "device-not-found"
    | "device-unreachable"
    | "command-timeout"
    | "command-failed"
    | "source-unavailable"
    | "pairing-failed"
    | "conflict"
    | "unauthorized"
    | "not-supported"
    | "bad-request";

export class BridgeError extends Error {
    readonly code: BridgeErrorCode;

    constructor(code: BridgeErrorCode, message: string, options?: { cause?: unknown }) {
        super(message, options);
        this.name = "BridgeError";
        this.code = code;
    }
}

export class DeviceNotFoundError extends BridgeError {
    constructor(id: string) {
        super("device-not-found", `No device with id or name "${id}"`);
        this.name = "DeviceNotFoundError";
    }
}

export class DeviceUnreachableError extends BridgeError {
    constructor(name: string, detail?: string, options?: { cause?: unknown }) {
        super("device-unreachable", `Device "${name}" is not reachable${detail ? `: ${detail}` : ""}`, options);
        this.name = "DeviceUnreachableError";
    }
}

export class CommandTimeoutError extends BridgeError {
    constructor(name: string, timeoutMs: number) {
        super("command-timeout", `Device "${name}" did not confirm the command within ${timeoutMs} ms`);
        this.name = "CommandTimeoutError";
    }
}

/** A short single-line description of any thrown value, without a stack trace. */
export function describeError(error: unknown): string {
    if (error instanceof Error) {
        const cause = error.cause instanceof Error ? ` (cause: ${error.cause.message})` : "";
        return `${error.name}: ${error.message}${cause}`.replace(/\s+/g, " ").trim();
    }
    return String(error);
}

/** The {@link BridgeErrorCode} of a thrown value, or "command-failed" for anything that is not a {@link BridgeError}. */
export function errorCodeOf(error: unknown): BridgeErrorCode {
    return error instanceof BridgeError ? error.code : "command-failed";
}
