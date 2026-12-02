import { createHash } from "node:crypto";
import { createSocket, type RemoteInfo, type Socket } from "node:dgram";
import { createServer, type IncomingMessage, type Server, type ServerResponse } from "node:http";
import { networkInterfaces } from "node:os";
import type { BridgeCore } from "../../core/BridgeCore.js";
import type { EventLog } from "../../core/EventLog.js";
import { BridgeError, describeError } from "../../core/errors.js";
import type { Log } from "../../core/log.js";
import type { BridgeDevice, DeviceRecord } from "../../core/types.js";
import type { Exposer } from "../Exposer.js";

export interface WemoExposerOptions {
    core: BridgeCore;
    log: Log;
    eventLog: EventLog;
    /** A device listens on this TCP port plus its slot number. */
    basePort: number;
    /** IPv4 address to listen on and announce. Unset picks the first non-internal IPv4 address. */
    address?: string;
    /** UDP port of the SSDP responder; 1900 in production. */
    ssdpPort: number;
    /** IPv4 addresses allowed to talk to the emulated sockets. Empty allows every private address. */
    allowedClients: string[];
}

interface Listener {
    record: DeviceRecord;
    server: Server;
    port: number;
}

const SSDP_ADDRESS = "239.255.255.250";

/** Search targets an Echo uses when it looks for WeMo devices. */
const SEARCH_TARGETS = ["urn:belkin:device:**", "upnp:rootdevice", "ssdp:all"];

/** The largest request body the emulated socket reads; a SOAP SetBinaryState call is a few hundred bytes. */
const MAX_BODY_BYTES = 16 * 1024;

/** A real M-SEARCH is about a hundred bytes. Anything much larger is not a search and is dropped unread. */
const MAX_SEARCH_BYTES = 1024;

/** Searches answered per second in total; a real Echo sends a handful per discovery. */
const MAX_SEARCHES_PER_SECOND = 10;

/** How many client addresses the status remembers. */
const MAX_SEEN_CLIENTS = 32;

/**
 * Presents devices to Alexa as Belkin WeMo sockets on the local network.
 *
 * This is the fallback for an Echo that cannot work with the Matter bridge. Echo devices find WeMo sockets on their
 * own: they send an SSDP search, read `setup.xml` from every answer and then switch the socket with a SOAP call
 * over plain HTTP. No cloud, no skill and no IPv6 are involved. Each device gets its own TCP port, because Alexa
 * tells emulated sockets apart by address and port.
 *
 * The protocol has no authentication. The emulation therefore only answers clients on the private network, and
 * only the listed ones when `allowedClients` is set.
 */
export class WemoExposer implements Exposer {
    readonly channel = "wemo" as const;
    readonly #options: WemoExposerOptions;
    readonly #core: BridgeCore;
    readonly #log: Log;
    readonly #listeners = new Map<string, Listener>();
    readonly #subscriptions: Array<() => void> = [];
    readonly #seenClients = new Map<string, number>();
    #ssdp: Socket | undefined;
    #searchWindow = 0;
    #searchesInWindow = 0;
    #address = "";
    #queue: Promise<void> = Promise.resolve();
    #searchesAnswered = 0;
    #running = false;

    constructor(options: WemoExposerOptions) {
        this.#options = options;
        this.#core = options.core;
        this.#log = options.log;
    }

    async start(): Promise<void> {
        if (this.#running) {
            throw new BridgeError("conflict", "The WeMo emulation is already running");
        }
        this.#address = this.#options.address ?? firstLanAddress();
        if (this.#options.address === undefined && this.#address === "127.0.0.1") {
            // Without a LAN address no Echo can reach the emulation; say so instead of looking healthy.
            this.#options.eventLog.record({
                level: "error",
                type: "wemo-no-lan-address",
                message:
                    "No IPv4 address of the local network was found, so the WeMo emulation is only reachable from this host. Set wemo.address or restart once the network is up.",
            });
        }
        this.#running = true;

        // Subscribe before listing the devices: a device that changes while the listeners are being opened is
        // then handled by the event instead of being missed.
        this.#subscriptions.push(
            this.#core.events.on("deviceAdded", device => this.#enqueue(() => this.#sync(device))),
            this.#core.events.on("deviceRemoved", device => this.#enqueue(() => this.#close(device.record.id))),
            this.#core.events.on("deviceUpdated", device => this.#enqueue(() => this.#sync(device))),
        );
        for (const device of this.#core.devices()) {
            this.#enqueue(() => this.#sync(device));
        }
        await this.#queue;

        await this.#startSsdp();
        this.#log.info(
            `WeMo emulation online at ${this.#address} with ${this.#listeners.size} device(s), SSDP on UDP ${this.#options.ssdpPort}`,
        );
    }

    async stop(): Promise<void> {
        this.#running = false;
        for (const unsubscribe of this.#subscriptions.splice(0)) {
            unsubscribe();
        }
        await this.#queue.catch(() => undefined);
        const ssdp = this.#ssdp;
        this.#ssdp = undefined;
        if (ssdp !== undefined) {
            await new Promise<void>(resolve => ssdp.close(() => resolve()));
        }
        for (const id of [...this.#listeners.keys()]) {
            await this.#close(id);
        }
    }

    /** The TCP port the emulated socket of a device listens on. */
    portOf(deviceId: string): number | undefined {
        return this.#listeners.get(deviceId)?.port;
    }

    status(): Record<string, unknown> {
        return {
            running: this.#running,
            address: this.#address,
            ssdpPort: this.#options.ssdpPort,
            searchesAnswered: this.#searchesAnswered,
            // Which clients talked to the emulation, and when. This is how to tell whether an Echo uses it at all.
            clients: [...this.#seenClients.entries()].map(([address, lastSeenAt]) => ({
                address,
                lastSeen: new Date(lastSeenAt).toISOString(),
            })),
            devices: [...this.#listeners.values()].map(listener => ({
                deviceId: listener.record.id,
                name: listener.record.name,
                port: listener.port,
            })),
        };
    }

    #enqueue(action: () => Promise<void>): void {
        this.#queue = this.#queue.then(action).catch(error => {
            this.#log.error(`Updating the WeMo emulation failed: ${describeError(error)}`);
        });
    }

    /** Opens or closes the listener of a device so that it matches the device's exposure. */
    async #sync(device: BridgeDevice): Promise<void> {
        if (!this.#running) {
            return;
        }
        const { record } = device;
        const exposed = record.exposure.includes("wemo") && this.#core.device(record.id) !== undefined;
        const listening = this.#listeners.has(record.id);
        if (exposed && !listening) {
            await this.#listen(record);
        } else if (!exposed && listening) {
            await this.#close(record.id);
        }
        // Name and state are read from the core on every request, so nothing else needs updating here.
    }

    async #listen(record: DeviceRecord): Promise<void> {
        if (this.#listeners.has(record.id)) {
            return;
        }
        const port = this.#options.basePort + record.slot;
        if (port > 65535) {
            this.#log.error(`"${record.name}" cannot be emulated: port ${port} is out of range`);
            return;
        }
        const server = createServer((request, response) => {
            this.#handle(record.id, request, response).catch(error => {
                this.#log.error(`WeMo request for "${record.name}" failed: ${describeError(error)}`);
                if (!response.headersSent) {
                    send(response, 500, soapFault("Action Failed"));
                }
            });
        });
        // A slow or silent client must not hold a connection open.
        server.requestTimeout = 10_000;
        server.headersTimeout = 5_000;
        server.keepAliveTimeout = 1_000;
        try {
            await new Promise<void>((resolve, reject) => {
                server.once("error", reject);
                server.listen(port, this.#address, () => {
                    server.off("error", reject);
                    resolve();
                });
            });
        } catch (error) {
            this.#options.eventLog.record({
                level: "error",
                type: "wemo-listen-failed",
                message: `Cannot listen on ${this.#address}:${port}: ${describeError(error)}`,
                deviceId: record.id,
                deviceName: record.name,
            });
            return;
        }
        this.#listeners.set(record.id, { record, server, port });
    }

    async #close(deviceId: string): Promise<void> {
        const listener = this.#listeners.get(deviceId);
        if (listener === undefined) {
            return;
        }
        this.#listeners.delete(deviceId);
        await new Promise<void>(resolve => {
            listener.server.close(() => resolve());
            listener.server.closeAllConnections();
        });
    }

    async #startSsdp(): Promise<void> {
        const socket = createSocket({ type: "udp4", reuseAddr: true });
        socket.on("message", (message, remote) => this.#onSearch(message, remote));
        socket.on("error", error => this.#log.warn(`SSDP socket error: ${describeError(error)}`));
        await new Promise<void>((resolve, reject) => {
            socket.once("error", reject);
            // Multicast is only received on the wildcard address; replies still go out from the chosen interface.
            socket.bind(this.#options.ssdpPort, () => {
                socket.off("error", reject);
                resolve();
            });
        });
        try {
            socket.addMembership(SSDP_ADDRESS, this.#address);
        } catch (error) {
            // Unicast searches still work, which is enough for tests and for a probe from the same host.
            this.#log.warn(`Could not join the SSDP multicast group on ${this.#address}: ${describeError(error)}`);
        }
        this.#ssdp = socket;
    }

    #onSearch(message: Buffer, remote: RemoteInfo): void {
        // The source address of a datagram can be forged, so nothing here may be expensive or unbounded.
        if (message.length > MAX_SEARCH_BYTES || !this.#allowed(remote.address)) {
            return;
        }
        const lines = message.toString("latin1").split("\r\n");
        if (!/^M-SEARCH \* HTTP\/1\.1$/i.test(lines[0]?.trim() ?? "")) {
            return;
        }
        let target: string | undefined;
        for (const line of lines) {
            if (line.slice(0, 3).toUpperCase() === "ST:") {
                target = line.slice(3).trim();
                break;
            }
        }
        if (target === undefined || !SEARCH_TARGETS.includes(target.toLowerCase())) {
            return;
        }
        const second = Math.floor(Date.now() / 1000);
        if (second !== this.#searchWindow) {
            this.#searchWindow = second;
            this.#searchesInWindow = 0;
        }
        if (++this.#searchesInWindow > MAX_SEARCHES_PER_SECOND) {
            return;
        }
        this.#noteClient(remote.address);
        this.#searchesAnswered++;
        this.#log.debug(`SSDP search for ${target} from ${remote.address}`);

        for (const listener of this.#listeners.values()) {
            const serial = serialOf(listener.record);
            const reply = [
                "HTTP/1.1 200 OK",
                "CACHE-CONTROL: max-age=86400",
                `DATE: ${new Date().toUTCString()}`,
                "EXT:",
                `LOCATION: http://${this.#address}:${listener.port}/setup.xml`,
                'OPT: "http://schemas.upnp.org/upnp/1/0/"; ns=01',
                `01-NLS: ${uuidOf(listener.record)}`,
                "SERVER: Unspecified, UPnP/1.0, Unspecified",
                "X-User-Agent: redsonic",
                `ST: ${target}`,
                `USN: uuid:Socket-1_0-${serial}::${target}`,
                "",
                "",
            ].join("\r\n");
            this.#ssdp?.send(reply, remote.port, remote.address, error => {
                if (error !== null) {
                    this.#log.debug(`SSDP reply to ${remote.address} failed: ${describeError(error)}`);
                }
            });
        }
    }

    async #handle(deviceId: string, request: IncomingMessage, response: ServerResponse): Promise<void> {
        const client = normalizeAddress(request.socket.remoteAddress ?? "");
        if (!this.#allowed(client)) {
            this.#log.warn(`WeMo request from ${client} refused: not an allowed client`);
            send(response, 403, "");
            return;
        }
        // A browser lured to a hostile page could be pointed at this port through DNS rebinding. Such a request
        // names the attacker's host and carries an Origin; an Echo addresses the socket by IP and sends neither.
        const host = String(request.headers.host ?? "").split(":")[0];
        if (host !== this.#address || request.headers.origin !== undefined) {
            this.#log.warn(`WeMo request from ${client} refused: unexpected Host or Origin header`);
            send(response, 403, "");
            return;
        }
        this.#noteClient(client);
        const device = this.#core.device(deviceId);
        if (device === undefined) {
            send(response, 404, "");
            return;
        }
        const path = (request.url ?? "/").split("?")[0] ?? "/";

        if (request.method === "GET" && path === "/setup.xml") {
            send(response, 200, setupXml(device.record));
            return;
        }
        if (request.method === "GET" && path === "/eventservice.xml") {
            send(response, 200, EVENT_SERVICE_XML);
            return;
        }
        if (request.method === "GET" && path === "/metainfoservice.xml") {
            send(response, 200, META_INFO_SERVICE_XML);
            return;
        }
        if (request.method !== "POST" || path !== "/upnp/control/basicevent1") {
            send(response, 404, "");
            return;
        }

        const body = await readBody(request);
        if (body === undefined) {
            send(response, 413, "");
            return;
        }
        const action = String(request.headers.soapaction ?? "").replace(/"/g, "");

        if (action.endsWith("#GetBinaryState")) {
            const current = this.#core.device(deviceId);
            if (current === undefined || !current.state.reachable || current.state.on === undefined) {
                // A socket that cannot say whether it is on is "not responding" to Alexa, which is the truth.
                send(response, 500, soapFault("Action Failed"));
                return;
            }
            send(response, 200, binaryStateResponse("Get", current.state.on));
            return;
        }
        if (action.endsWith("#SetBinaryState")) {
            const value = /<BinaryState>\s*([01])\s*<\/BinaryState>/i.exec(body)?.[1];
            if (value === undefined) {
                send(response, 400, soapFault("Invalid Args"));
                return;
            }
            const on = value === "1";
            try {
                await this.#core.setOnOff(deviceId, on, "wemo");
            } catch {
                // The core has logged the failure. Alexa gets an error instead of a false confirmation.
                send(response, 500, soapFault("Action Failed"));
                return;
            }
            send(response, 200, binaryStateResponse("Set", on));
            return;
        }
        if (action.endsWith("#GetFriendlyName")) {
            send(response, 200, friendlyNameResponse(device.record.name));
            return;
        }
        send(response, 500, soapFault("Invalid Action"));
    }

    /** Remembers that a client talked to the emulation, keeping only the most recent ones. */
    #noteClient(address: string): void {
        this.#seenClients.delete(address);
        this.#seenClients.set(address, Date.now());
        while (this.#seenClients.size > MAX_SEEN_CLIENTS) {
            const oldest = this.#seenClients.keys().next().value;
            if (oldest === undefined) {
                break;
            }
            this.#seenClients.delete(oldest);
        }
    }

    #allowed(address: string): boolean {
        const normalized = normalizeAddress(address);
        const { allowedClients } = this.#options;
        if (allowedClients.length > 0) {
            return allowedClients.includes(normalized);
        }
        return isPrivateIpv4(normalized);
    }
}

/** A serial number for the emulated socket, derived from the registry id so that it never changes. */
export function serialOf(record: Pick<DeviceRecord, "id">): string {
    return `MEB${createHash("sha256").update(record.id).digest("hex").slice(0, 11).toUpperCase()}`;
}

function uuidOf(record: Pick<DeviceRecord, "id">): string {
    const hex = createHash("sha256").update(`uuid:${record.id}`).digest("hex");
    return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20, 32)}`;
}

function setupXml(record: DeviceRecord): string {
    return [
        '<?xml version="1.0"?>',
        '<root xmlns="urn:Belkin:device-1-0">',
        "<specVersion><major>1</major><minor>0</minor></specVersion>",
        "<device>",
        "<deviceType>urn:Belkin:device:controllee:1</deviceType>",
        `<friendlyName>${escapeXml(record.name)}</friendlyName>`,
        "<manufacturer>Belkin International Inc.</manufacturer>",
        "<modelName>Socket</modelName>",
        "<modelNumber>3.1415</modelNumber>",
        "<modelDescription>Belkin Plugin Socket 1.0</modelDescription>",
        `<UDN>uuid:Socket-1_0-${serialOf(record)}</UDN>`,
        `<serialNumber>${serialOf(record)}</serialNumber>`,
        "<binaryState>0</binaryState>",
        "<serviceList>",
        "<service>",
        "<serviceType>urn:Belkin:service:basicevent:1</serviceType>",
        "<serviceId>urn:Belkin:serviceId:basicevent1</serviceId>",
        "<controlURL>/upnp/control/basicevent1</controlURL>",
        "<eventSubURL>/upnp/event/basicevent1</eventSubURL>",
        "<SCPDURL>/eventservice.xml</SCPDURL>",
        "</service>",
        "<service>",
        "<serviceType>urn:Belkin:service:metainfo:1</serviceType>",
        "<serviceId>urn:Belkin:serviceId:metainfo1</serviceId>",
        "<controlURL>/upnp/control/metainfo1</controlURL>",
        "<eventSubURL>/upnp/event/metainfo1</eventSubURL>",
        "<SCPDURL>/metainfoservice.xml</SCPDURL>",
        "</service>",
        "</serviceList>",
        "</device>",
        "</root>",
        "",
    ].join("\r\n");
}

const EVENT_SERVICE_XML = [
    '<?xml version="1.0"?>',
    '<scpd xmlns="urn:Belkin:service-1-0">',
    "<specVersion><major>1</major><minor>0</minor></specVersion>",
    "<actionList>",
    "<action><name>SetBinaryState</name><argumentList><argument><retval/><name>BinaryState</name>" +
        "<relatedStateVariable>BinaryState</relatedStateVariable><direction>in</direction></argument></argumentList></action>",
    "<action><name>GetBinaryState</name><argumentList><argument><retval/><name>BinaryState</name>" +
        "<relatedStateVariable>BinaryState</relatedStateVariable><direction>out</direction></argument></argumentList></action>",
    "</actionList>",
    "<serviceStateTable>",
    '<stateVariable sendEvents="yes"><name>BinaryState</name><dataType>bool</dataType><defaultValue>0</defaultValue></stateVariable>',
    "</serviceStateTable>",
    "</scpd>",
    "",
].join("\r\n");

const META_INFO_SERVICE_XML = [
    '<?xml version="1.0"?>',
    '<scpd xmlns="urn:Belkin:service-1-0">',
    "<specVersion><major>1</major><minor>0</minor></specVersion>",
    "<actionList>",
    "<action><name>GetMetaInfo</name><argumentList><argument><retval/><name>GetMetaInfo</name>" +
        "<relatedStateVariable>MetaInfo</relatedStateVariable><direction>in</direction></argument></argumentList></action>",
    "</actionList>",
    "<serviceStateTable>",
    '<stateVariable sendEvents="yes"><name>MetaInfo</name><dataType>string</dataType><defaultValue>0</defaultValue></stateVariable>',
    "</serviceStateTable>",
    "</scpd>",
    "",
].join("\r\n");

function binaryStateResponse(verb: "Get" | "Set", on: boolean): string {
    return soapEnvelope(
        `<u:${verb}BinaryStateResponse xmlns:u="urn:Belkin:service:basicevent:1">` +
            `<BinaryState>${on ? 1 : 0}</BinaryState>` +
            `</u:${verb}BinaryStateResponse>`,
    );
}

function friendlyNameResponse(name: string): string {
    return soapEnvelope(
        '<u:GetFriendlyNameResponse xmlns:u="urn:Belkin:service:basicevent:1">' +
            `<FriendlyName>${escapeXml(name)}</FriendlyName>` +
            "</u:GetFriendlyNameResponse>",
    );
}

function soapFault(description: string): string {
    return soapEnvelope(
        "<s:Fault><faultcode>s:Client</faultcode><faultstring>UPnPError</faultstring><detail>" +
            '<UPnPError xmlns="urn:schemas-upnp-org:control-1-0"><errorCode>501</errorCode>' +
            `<errorDescription>${escapeXml(description)}</errorDescription></UPnPError></detail></s:Fault>`,
    );
}

function soapEnvelope(body: string): string {
    return (
        '<s:Envelope xmlns:s="http://schemas.xmlsoap.org/soap/envelope/" ' +
        's:encodingStyle="http://schemas.xmlsoap.org/soap/encoding/"><s:Body>\r\n' +
        `${body}\r\n</s:Body></s:Envelope>\r\n`
    );
}

function send(response: ServerResponse, status: number, body: string): void {
    const payload = Buffer.from(body, "utf8");
    response.writeHead(status, {
        "CONTENT-TYPE": 'text/xml; charset="utf-8"',
        "CONTENT-LENGTH": payload.length,
        SERVER: "Unspecified, UPnP/1.0, Unspecified",
        "X-User-Agent": "redsonic",
        CONNECTION: "close",
    });
    response.end(payload);
}

/** Reads a request body as text, or returns `undefined` when it is larger than the emulation accepts. */
function readBody(request: IncomingMessage): Promise<string | undefined> {
    return new Promise((resolve, reject) => {
        const chunks: Buffer[] = [];
        let size = 0;
        request.on("data", (chunk: Buffer) => {
            size += chunk.length;
            if (size > MAX_BODY_BYTES) {
                request.destroy();
                resolve(undefined);
                return;
            }
            chunks.push(chunk);
        });
        request.on("end", () => resolve(Buffer.concat(chunks).toString("utf8")));
        request.on("error", reject);
    });
}

function escapeXml(text: string): string {
    return text.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;").replace(/'/g, "&apos;");
}

/** Strips the IPv4-mapped IPv6 prefix Node reports for IPv4 clients of a dual-stack socket. */
function normalizeAddress(address: string): string {
    return address.startsWith("::ffff:") ? address.slice(7) : address;
}

/** True for loopback, link-local and RFC 1918 addresses: clients that are on the home network. */
export function isPrivateIpv4(address: string): boolean {
    const parts = address.split(".").map(Number);
    if (parts.length !== 4 || parts.some(part => !Number.isInteger(part) || part < 0 || part > 255)) {
        return false;
    }
    const [a, b] = parts as [number, number, number, number];
    return a === 10 || a === 127 || (a === 172 && b >= 16 && b <= 31) || (a === 192 && b === 168) || (a === 169 && b === 254);
}

/** The first IPv4 address of a network interface that is not the loopback, or the loopback as a last resort. */
export function firstLanAddress(): string {
    for (const addresses of Object.values(networkInterfaces())) {
        for (const address of addresses ?? []) {
            if (address.family === "IPv4" && !address.internal) {
                return address.address;
            }
        }
    }
    return "127.0.0.1";
}
