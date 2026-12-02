import { createSocket, type Socket } from "node:dgram";
import { networkInterfaces } from "node:os";
import { decodeRecords, DnsType, encodeQuery } from "./dns.js";

export interface MdnsService {
    /** Service type, e.g. "_matter._tcp.local". */
    service: string;
    /** Instance label, the part before the service type. */
    instance: string;
    host?: string;
    port?: number;
    txt: Record<string, string>;
    addresses: string[];
}

export interface MdnsScanOptions {
    /** Service types to look for, e.g. "_matter._tcp.local". */
    services: string[];
    /** How long to listen for answers. */
    timeoutMs?: number;
    /** Where to send the queries; the mDNS multicast groups by default. Tests point this at a fake responder. */
    targets?: Array<{ family: "udp4" | "udp6"; address: string; port: number }>;
}

/**
 * Looks for DNS-SD services on the local network.
 *
 * The scanner sends its questions from an ephemeral port, which makes every mDNS responder answer it directly
 * (RFC 6762 section 6.7). It therefore needs no access to UDP port 5353 and does not disturb a running bridge or
 * system mDNS daemon. IPv6 is used in addition to IPv4 where the host has it.
 */
export async function scanMdns(options: MdnsScanOptions): Promise<MdnsService[]> {
    const timeoutMs = options.timeoutMs ?? 3000;
    const sockets: Array<{ socket: Socket; send: (message: Buffer) => void }> = [];

    const pointers = new Map<string, Set<string>>();
    const servers = new Map<string, { host: string; port: number }>();
    const texts = new Map<string, Record<string, string>>();
    const addresses = new Map<string, Set<string>>();

    const onMessage = (message: Buffer) => {
        for (const record of decodeRecords(message)) {
            const owner = record.name.toLowerCase();
            if (record.type === DnsType.PTR) {
                let set = pointers.get(owner);
                if (set === undefined) {
                    set = new Set();
                    pointers.set(owner, set);
                }
                set.add(record.target);
            } else if (record.type === DnsType.SRV) {
                servers.set(owner, { host: record.target, port: record.port });
            } else if (record.type === DnsType.TXT) {
                texts.set(owner, record.entries);
            } else {
                let set = addresses.get(owner);
                if (set === undefined) {
                    set = new Set();
                    addresses.set(owner, set);
                }
                set.add(record.address);
            }
        }
    };

    for (const family of ["udp4", "udp6"] as const) {
        const explicit = options.targets?.filter(target => target.family === family);
        if (options.targets !== undefined && (explicit === undefined || explicit.length === 0)) {
            continue;
        }
        try {
            const socket = createSocket({ type: family });
            socket.on("message", onMessage);
            socket.on("error", () => undefined);
            await new Promise<void>((resolve, reject) => {
                socket.once("error", reject);
                socket.bind(0, () => {
                    socket.off("error", reject);
                    resolve();
                });
            });
            const sendTo = (message: Buffer, port: number, address: string) =>
                new Promise<void>(resolve => socket.send(message, port, address, () => resolve()));
            // The outgoing interface is a property of the socket that is read when a datagram actually leaves, which
            // is after send() returns. Each datagram is therefore sent and awaited before the interface changes.
            let sending: Promise<void> = Promise.resolve();
            const send = (message: Buffer) => {
                sending = sending.then(async () => {
                    if (explicit !== undefined) {
                        for (const target of explicit) {
                            await sendTo(message, target.port, target.address);
                        }
                        return;
                    }
                    for (const [name, entries] of Object.entries(networkInterfaces())) {
                        for (const entry of entries ?? []) {
                            if (entry.internal) {
                                continue;
                            }
                            try {
                                if (family === "udp4" && entry.family === "IPv4") {
                                    socket.setMulticastInterface(entry.address);
                                    await sendTo(message, 5353, "224.0.0.251");
                                } else if (family === "udp6" && entry.family === "IPv6" && entry.address.startsWith("fe80")) {
                                    socket.setMulticastInterface(`::%${name}`);
                                    await sendTo(message, 5353, `ff02::fb%${name}`);
                                }
                            } catch {
                                // An interface that cannot send multicast is simply skipped.
                            }
                        }
                    }
                });
            };
            sockets.push({ socket, send });
        } catch {
            // The host has no such address family (IPv6 disabled, for example).
        }
    }

    const ask = (questions: Array<{ name: string; type: number }>) => {
        // Small batches keep every query well below the size a responder accepts.
        for (let i = 0; i < questions.length; i += 8) {
            const message = encodeQuery(questions.slice(i, i + 8), { unicastResponse: true });
            for (const { send } of sockets) {
                send(message);
            }
        }
    };

    const services = options.services.map(service => service.toLowerCase());
    const followUp = () => {
        const questions: Array<{ name: string; type: number }> = [];
        for (const service of services) {
            for (const instance of pointers.get(service) ?? []) {
                const key = instance.toLowerCase();
                if (!servers.has(key)) {
                    questions.push({ name: instance, type: DnsType.SRV });
                }
                if (!texts.has(key)) {
                    questions.push({ name: instance, type: DnsType.TXT });
                }
                const host = servers.get(key)?.host;
                if (host !== undefined && !addresses.has(host.toLowerCase())) {
                    questions.push({ name: host, type: DnsType.A }, { name: host, type: DnsType.AAAA });
                }
            }
        }
        if (questions.length > 0) {
            ask(questions);
        }
    };

    if (sockets.length > 0) {
        ask(services.map(name => ({ name, type: DnsType.PTR })));
        const steps = [0.25, 0.5, 0.75].map(fraction => setTimeout(followUp, timeoutMs * fraction));
        await new Promise(resolve => setTimeout(resolve, timeoutMs));
        for (const step of steps) {
            clearTimeout(step);
        }
    }
    await Promise.all(sockets.map(({ socket }) => new Promise<void>(resolve => socket.close(() => resolve()))));

    const found: MdnsService[] = [];
    for (const service of services) {
        for (const instance of pointers.get(service) ?? []) {
            const key = instance.toLowerCase();
            const server = servers.get(key);
            const suffix = `.${service}`;
            found.push({
                service,
                instance: key.endsWith(suffix) ? instance.slice(0, instance.length - suffix.length) : instance,
                host: server?.host,
                port: server?.port,
                txt: texts.get(key) ?? {},
                addresses: server === undefined ? [] : [...(addresses.get(server.host.toLowerCase()) ?? [])].sort(),
            });
        }
    }
    return found;
}
