import { request } from "node:http";
import { BridgeError, type BridgeErrorCode } from "../core/errors.js";

/**
 * Client of the admin interface, used by the `meb` command. It talks to a running bridge over its Unix socket and
 * deliberately imports nothing from the Matter stack, so commands start instantly.
 */
export class AdminClient {
    readonly #socketPath: string;

    constructor(socketPath: string) {
        this.#socketPath = socketPath;
    }

    get<T = unknown>(path: string): Promise<T> {
        return this.#call<T>("GET", path);
    }

    post<T = unknown>(path: string, body?: unknown, timeoutMs?: number): Promise<T> {
        return this.#call<T>("POST", path, body, timeoutMs);
    }

    patch<T = unknown>(path: string, body: unknown): Promise<T> {
        return this.#call<T>("PATCH", path, body);
    }

    delete<T = unknown>(path: string): Promise<T> {
        return this.#call<T>("DELETE", path);
    }

    #call<T>(method: string, path: string, body?: unknown, timeoutMs = 60_000): Promise<T> {
        const payload = body === undefined ? undefined : Buffer.from(JSON.stringify(body));
        return new Promise<T>((resolve, reject) => {
            const call = request(
                {
                    socketPath: this.#socketPath,
                    method,
                    path,
                    headers:
                        payload === undefined
                            ? {}
                            : { "content-type": "application/json", "content-length": payload.length },
                    timeout: timeoutMs,
                },
                response => {
                    const chunks: Buffer[] = [];
                    response.on("data", (chunk: Buffer) => chunks.push(chunk));
                    response.on("end", () => {
                        let parsed: unknown;
                        try {
                            parsed = JSON.parse(Buffer.concat(chunks).toString("utf8"));
                        } catch {
                            reject(new BridgeError("command-failed", "The bridge sent an unreadable answer"));
                            return;
                        }
                        const failure = (parsed as { error?: { code?: BridgeErrorCode; message?: string } } | null)?.error;
                        if ((response.statusCode ?? 500) >= 400 || failure !== undefined) {
                            reject(new BridgeError(failure?.code ?? "command-failed", failure?.message ?? "Request failed"));
                            return;
                        }
                        resolve(parsed as T);
                    });
                },
            );
            call.on("timeout", () => call.destroy(new BridgeError("command-timeout", "The bridge did not answer in time")));
            call.on("error", error => {
                const code = (error as NodeJS.ErrnoException).code;
                if (code === "ENOENT" || code === "ECONNREFUSED") {
                    reject(
                        new BridgeError(
                            "source-unavailable",
                            `No running bridge found at ${this.#socketPath}. Start it with "meb run" or check the data directory.`,
                        ),
                    );
                } else if (code === "EACCES" || code === "EPERM") {
                    reject(
                        new BridgeError(
                            "unauthorized",
                            `No permission to use ${this.#socketPath}. Run the command as the user the bridge runs as.`,
                        ),
                    );
                } else {
                    reject(error);
                }
            });
            if (payload !== undefined) {
                call.write(payload);
            }
            call.end();
        });
    }
}
