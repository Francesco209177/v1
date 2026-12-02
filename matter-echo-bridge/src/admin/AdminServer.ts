import { QrCode } from "@matter/main/types";
import { chmod, lstat, rm } from "node:fs/promises";
import { createServer, type IncomingMessage, type Server, type ServerResponse } from "node:http";
import { connect } from "node:net";
import type { BridgeApp } from "../app/BridgeApp.js";
import type { BridgeEventLevel } from "../core/EventLog.js";
import { BridgeError, type BridgeErrorCode, describeError } from "../core/errors.js";
import type { Log } from "../core/log.js";
import type { ExposureChannel } from "../core/types.js";
import type { MatterBridgeExposer } from "../northbound/matter/MatterBridgeExposer.js";
import type { MatterControllerSource, PairingRequest } from "../southbound/matter/MatterControllerSource.js";

const MAX_BODY_BYTES = 64 * 1024;

const HTTP_STATUS: Record<BridgeErrorCode, number> = {
    "bad-request": 400,
    "config-invalid": 400,
    unauthorized: 401,
    "device-not-found": 404,
    conflict: 409,
    "not-supported": 501,
    "command-failed": 502,
    "pairing-failed": 502,
    "device-unreachable": 503,
    "source-unavailable": 503,
    "command-timeout": 504,
};

interface Request {
    method: string;
    segments: string[];
    query: URLSearchParams;
    body: Record<string, unknown>;
}

/**
 * The bridge's management interface: JSON over HTTP on a Unix domain socket.
 *
 * There are no credentials. Access is decided by the file system: the socket sits in the owner-only data directory
 * and is itself owner-only, so only the user the bridge runs as (and root) can reach it. Nothing listens on the
 * network. The `meb` command is the client.
 */
export class AdminServer {
    readonly #app: BridgeApp;
    readonly #socketPath: string;
    readonly #log: Log;
    #server: Server | undefined;

    constructor(app: BridgeApp, socketPath: string, log: Log) {
        this.#app = app;
        this.#socketPath = socketPath;
        this.#log = log;
    }

    async start(): Promise<void> {
        if (await socketIsAlive(this.#socketPath)) {
            throw new BridgeError("conflict", `Another bridge instance is already serving ${this.#socketPath}`);
        }
        // Only a socket left behind by an earlier run is cleared away; any other file at that path is a
        // misconfiguration and must not be deleted.
        const existing = await lstat(this.#socketPath).catch(() => undefined);
        if (existing !== undefined && !existing.isSocket()) {
            throw new BridgeError("config-invalid", `admin.socketPath ${this.#socketPath} exists and is not a socket`);
        }
        await rm(this.#socketPath, { force: true });

        const server = createServer((request, response) => {
            this.#serve(request, response).catch(error => {
                this.#log.error(`Admin request failed unexpectedly: ${describeError(error)}`);
                if (!response.headersSent) {
                    sendJson(response, 500, { error: { code: "command-failed", message: "Internal error" } });
                }
            });
        });
        // The socket must never exist with wider permissions, not even for an instant, so it is created under a
        // restrictive umask rather than narrowed afterwards.
        const previousUmask = process.umask(0o177);
        try {
            await new Promise<void>((resolve, reject) => {
                server.once("error", reject);
                server.listen(this.#socketPath, () => {
                    server.off("error", reject);
                    resolve();
                });
            });
        } finally {
            process.umask(previousUmask);
        }
        await chmod(this.#socketPath, 0o600);
        this.#server = server;
        this.#log.info(`Admin interface listening on ${this.#socketPath}`);
    }

    async stop(): Promise<void> {
        const server = this.#server;
        this.#server = undefined;
        if (server !== undefined) {
            await new Promise<void>(resolve => {
                server.close(() => resolve());
                server.closeAllConnections();
            });
            await rm(this.#socketPath, { force: true });
        }
    }

    async #serve(request: IncomingMessage, response: ServerResponse): Promise<void> {
        let parsed: Request;
        try {
            parsed = await parseRequest(request);
        } catch (error) {
            sendError(response, error);
            return;
        }
        try {
            const result = await this.#route(parsed);
            sendJson(response, 200, result ?? { ok: true });
        } catch (error) {
            if (!(error instanceof BridgeError)) {
                this.#log.error(`Admin ${parsed.method} /${parsed.segments.join("/")} failed: ${describeError(error)}`);
            }
            sendError(response, error);
        }
    }

    async #route({ method, segments, query, body }: Request): Promise<unknown> {
        const app = this.#app;
        const [version, area, a, b] = segments;
        if (version !== "v1") {
            throw new BridgeError("bad-request", "Unknown API version");
        }
        const route = `${method} ${area ?? ""}`;

        switch (route) {
            case "GET status":
                return app.status();

            case "GET events":
                return app.eventLog.recent({
                    limit: positiveInt(query.get("limit")) ?? 50,
                    level: levelOf(query.get("level")),
                });

            case "GET devices":
                return (app.status() as { devices: unknown }).devices;

            case "POST devices": {
                const device = app.core.resolve(required(a, "device"));
                if (b !== "state") {
                    break;
                }
                if (body.toggle === true) {
                    return { on: await app.core.toggle(device.record.id, "admin") };
                }
                if (typeof body.on !== "boolean") {
                    throw new BridgeError("bad-request", 'Send {"on": true|false} or {"toggle": true}');
                }
                await app.core.setOnOff(device.record.id, body.on, "admin");
                return { on: body.on };
            }

            case "PATCH devices": {
                const device = app.core.resolve(required(a, "device"));
                if (typeof body.name === "string") {
                    app.core.rename(device.record.id, body.name);
                }
                if (body.exposure !== undefined) {
                    app.core.setExposure(device.record.id, exposureOf(body.exposure));
                }
                return summary(app.core.resolve(device.record.id));
            }

            case "DELETE devices": {
                const device = app.core.resolve(required(a, "device"));
                const siblings = app.core.siblings(device.record.id).map(sibling => sibling.record.name);
                await app.core.forget(device.record.id, {
                    force: query.get("force") === "1",
                    wholeUnit: query.get("all") === "1",
                });
                return { removed: [device.record.name, ...siblings] };
            }

            case "GET matter":
                if (a === "discover") {
                    const timeout = Math.min(positiveInt(query.get("timeout")) ?? 5, 60);
                    return this.#matter().discover(timeout);
                }
                if (a === "nodes") {
                    return this.#matter().nodes();
                }
                break;

            case "POST matter":
                if (a === "pair") {
                    return this.#matter().pair(pairingRequestOf(body));
                }
                if (a === "nodes" && segments[4] === "share") {
                    return this.#matter().openPairingWindow(required(b, "node id"), positiveInt(String(body.timeoutSeconds ?? "")) ?? 300);
                }
                break;

            case "DELETE matter":
                if (a === "nodes") {
                    await this.#matter().unpairNode(required(b, "node id"), { force: query.get("force") === "1" });
                    return { unpaired: b };
                }
                break;

            case "GET bridge":
                if (a === "pairing") {
                    return pairingView(this.#bridge());
                }
                break;

            case "POST bridge":
                if (a === "open") {
                    await this.#bridge().openPairingWindow();
                    return pairingView(this.#bridge());
                }
                if (a === "reset") {
                    await this.#bridge().factoryReset();
                    return pairingView(this.#bridge());
                }
                break;
        }
        throw new BridgeError("bad-request", `Unknown request ${method} /${segments.join("/")}`);
    }

    #matter(): MatterControllerSource {
        const matter = this.#app.matter;
        if (matter === undefined) {
            throw new BridgeError("source-unavailable", "The Matter controller is disabled in the configuration");
        }
        return matter;
    }

    #bridge(): MatterBridgeExposer {
        const bridge = this.#app.matterBridge;
        if (bridge === undefined) {
            throw new BridgeError("source-unavailable", "The Matter bridge is disabled in the configuration");
        }
        return bridge;
    }
}

function pairingView(bridge: MatterBridgeExposer): Record<string, unknown> {
    const info = bridge.pairingInfo();
    return {
        ...info,
        qrText: QrCode.get(info.qrPairingCode),
        fabrics: bridge.fabrics(),
    };
}

function summary(device: { record: { id: string; name: string; exposure: string[] }; state: { on?: boolean; reachable: boolean } }) {
    return {
        id: device.record.id,
        name: device.record.name,
        exposure: device.record.exposure,
        on: device.state.on ?? null,
        reachable: device.state.reachable,
    };
}

function pairingRequestOf(body: Record<string, unknown>): PairingRequest {
    const request: PairingRequest = {};
    if (typeof body.pairingCode === "string") {
        request.pairingCode = body.pairingCode;
    }
    if (typeof body.passcode === "number") {
        request.passcode = body.passcode;
    }
    if (typeof body.discriminator === "number") {
        request.discriminator = body.discriminator;
    }
    if (typeof body.name === "string" && body.name.trim().length > 0) {
        request.name = body.name;
    }
    if (typeof body.timeoutSeconds === "number") {
        request.timeoutSeconds = Math.min(Math.max(body.timeoutSeconds, 10), 600);
    }
    const wifi = body.wifi as { ssid?: unknown; password?: unknown } | undefined;
    if (wifi !== undefined && typeof wifi.ssid === "string" && typeof wifi.password === "string") {
        request.wifi = { ssid: wifi.ssid, password: wifi.password };
    }
    const thread = body.thread as { networkName?: unknown; operationalDataset?: unknown } | undefined;
    if (thread !== undefined && typeof thread.operationalDataset === "string") {
        request.thread = {
            ...(typeof thread.networkName === "string" && thread.networkName.length > 0 ? { networkName: thread.networkName } : {}),
            operationalDataset: thread.operationalDataset,
        };
    }
    return request;
}

function exposureOf(value: unknown): ExposureChannel[] {
    if (!Array.isArray(value) || value.some(channel => channel !== "matter" && channel !== "wemo")) {
        throw new BridgeError("bad-request", 'exposure must be a list containing "matter" and/or "wemo"');
    }
    return value as ExposureChannel[];
}

function levelOf(value: string | null): BridgeEventLevel | undefined {
    return value === "info" || value === "warn" || value === "error" ? value : undefined;
}

function positiveInt(value: string | null): number | undefined {
    if (value === null || !/^\d+$/.test(value)) {
        return undefined;
    }
    const number = Number(value);
    return number > 0 ? number : undefined;
}

function required(value: string | undefined, what: string): string {
    if (value === undefined || value.length === 0) {
        throw new BridgeError("bad-request", `Missing ${what}`);
    }
    return value;
}

async function parseRequest(request: IncomingMessage): Promise<Request> {
    const url = new URL(request.url ?? "/", "http://admin");
    let segments: string[];
    try {
        segments = url.pathname
            .split("/")
            .filter(segment => segment.length > 0)
            .map(segment => decodeURIComponent(segment));
    } catch {
        throw new BridgeError("bad-request", "Malformed request path");
    }
    const chunks: Buffer[] = [];
    let size = 0;
    for await (const chunk of request) {
        size += (chunk as Buffer).length;
        if (size > MAX_BODY_BYTES) {
            throw new BridgeError("bad-request", "Request body too large");
        }
        chunks.push(chunk as Buffer);
    }
    let body: Record<string, unknown> = {};
    if (size > 0) {
        try {
            const parsed: unknown = JSON.parse(Buffer.concat(chunks).toString("utf8"));
            if (parsed === null || typeof parsed !== "object" || Array.isArray(parsed)) {
                throw new Error("not an object");
            }
            body = parsed as Record<string, unknown>;
        } catch {
            throw new BridgeError("bad-request", "The request body must be a JSON object");
        }
    }
    return { method: request.method ?? "GET", segments, query: url.searchParams, body };
}

function sendJson(response: ServerResponse, status: number, value: unknown): void {
    const payload = Buffer.from(JSON.stringify(value, (_key, item) => (typeof item === "bigint" ? item.toString() : item)));
    response.writeHead(status, { "content-type": "application/json", "content-length": payload.length });
    response.end(payload);
}

function sendError(response: ServerResponse, error: unknown): void {
    if (error instanceof BridgeError) {
        sendJson(response, HTTP_STATUS[error.code], { error: { code: error.code, message: error.message } });
    } else {
        sendJson(response, 500, { error: { code: "command-failed", message: describeError(error) } });
    }
}

/** True when something accepts connections on the socket, i.e. another instance is running. */
function socketIsAlive(path: string): Promise<boolean> {
    return new Promise(resolve => {
        const socket = connect(path);
        socket.once("connect", () => {
            socket.destroy();
            resolve(true);
        });
        socket.once("error", () => resolve(false));
    });
}
