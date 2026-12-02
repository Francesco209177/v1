import { createSocket } from "node:dgram";
import { readFile } from "node:fs/promises";
import { createServer } from "node:net";
import { networkInterfaces } from "node:os";
import { type MdnsService, scanMdns } from "./MdnsScanner.js";

export type CheckStatus = "ok" | "info" | "warn" | "fail";

export interface DiagnosticCheck {
    id: string;
    title: string;
    status: CheckStatus;
    detail: string;
    /** What to do about it. */
    hint?: string;
}

export interface DiagnosticReport {
    generatedAt: string;
    checks: DiagnosticCheck[];
    /** Matter nodes already commissioned by some ecosystem, as seen through mDNS. */
    operationalNodes: Array<{ instance: string; host?: string; addresses: string[]; likelyThread: boolean }>;
    /** Matter devices that are in pairing mode on the IP network. */
    commissionable: Array<{ name?: string; discriminator?: string; vendorProduct?: string; mode?: string; addresses: string[] }>;
    threadBorderRouters: Array<{ name: string; vendor?: string; model?: string; network?: string; addresses: string[] }>;
    amazonDevices: Array<{ name: string; addresses: string[] }>;
    /** Plain-language conclusions, most important first. */
    conclusions: string[];
}

export interface DiagnosticsOptions {
    /** Ports the bridge is configured to use. */
    matterBridgePort: number;
    wemoEnabled: boolean;
    wemoSsdpPort: number;
    /** True when a bridge is running on this host; its ports are then expected to be in use. */
    bridgeRunning: boolean;
    /** Status of the running bridge, if any. */
    bridgeStatus?: Record<string, unknown>;
    scanTimeoutMs?: number;
    /** Replaces the mDNS scan in tests. */
    scan?: (services: string[], timeoutMs: number) => Promise<MdnsService[]>;
}

const SERVICES = {
    operational: "_matter._tcp.local",
    commissionable: "_matterc._udp.local",
    thread: "_meshcop._udp.local",
    amazon: "_amzn-wplay._tcp.local",
} as const;

/**
 * Examines the host and the local network for the conditions Matter needs, and for what is actually out there:
 * plugs, Thread border routers, Echo devices. The result separates "the host cannot do Matter", "the network hides
 * the devices" and "the plugs are on Thread, which this Echo cannot reach".
 *
 * User-facing texts are in Italian, like the rest of the command-line interface.
 */
export async function runDiagnostics(options: DiagnosticsOptions): Promise<DiagnosticReport> {
    const checks: DiagnosticCheck[] = [];
    const conclusions: string[] = [];

    // --- Node.js
    const [major = 0, minor = 0] = process.versions.node.split(".").map(Number);
    const nodeOk = (major === 20 && minor >= 19) || (major === 22 && minor >= 13) || major > 22;
    checks.push({
        id: "node",
        title: "Versione di Node.js",
        status: nodeOk ? "ok" : "fail",
        detail: `Node.js ${process.versions.node}`,
        hint: nodeOk ? undefined : "Serve Node.js 20.19+ oppure 22.13+.",
    });

    // --- interfaces and IPv6
    const interfaces = Object.entries(networkInterfaces())
        .map(([name, entries]) => ({ name, entries: (entries ?? []).filter(entry => !entry.internal) }))
        .filter(item => item.entries.length > 0);
    const hasIpv6Kernel = await ipv6Available();
    const withLinkLocal = interfaces.filter(item => item.entries.some(entry => entry.family === "IPv6" && entry.address.startsWith("fe80")));
    const description = interfaces
        .map(item => `${item.name}: ${item.entries.map(entry => entry.address).join(", ")}`)
        .join("; ");
    if (!hasIpv6Kernel) {
        checks.push({
            id: "ipv6",
            title: "IPv6 sull'host",
            status: "fail",
            detail: `IPv6 è disattivato nel sistema operativo. Interfacce: ${description || "nessuna"}`,
            hint: "Matter richiede IPv6 (bastano gli indirizzi link-local fe80::, non serve IPv6 verso Internet). Riattivalo: sysctl net.ipv6.conf.all.disable_ipv6=0 e togli ipv6.disable=1 dai parametri del kernel.",
        });
        conclusions.push("Su questo host IPv6 è disattivato: né il controller né il bridge Matter possono funzionare finché non viene riattivato.");
    } else if (withLinkLocal.length === 0) {
        checks.push({
            id: "ipv6",
            title: "IPv6 sull'host",
            status: "fail",
            detail: `Nessuna interfaccia di rete ha un indirizzo IPv6 link-local. Interfacce: ${description || "nessuna"}`,
            hint: "Controlla che l'interfaccia verso la rete di casa sia attiva e che IPv6 non sia disattivato per quell'interfaccia.",
        });
    } else {
        checks.push({
            id: "ipv6",
            title: "IPv6 sull'host",
            status: "ok",
            detail: description,
        });
    }

    // --- Linux routing settings needed to reach Thread devices behind someone else's border router
    for (const item of withLinkLocal) {
        const acceptRa = await sysctl(`net/ipv6/conf/${item.name}/accept_ra`);
        const routeInfo = await sysctl(`net/ipv6/conf/${item.name}/accept_ra_rt_info_max_plen`);
        const forwarding = await sysctl(`net/ipv6/conf/${item.name}/forwarding`);
        if (acceptRa === undefined || routeInfo === undefined) {
            continue;
        }
        const ready = acceptRa >= 1 && routeInfo >= 64 && !(forwarding === 1 && acceptRa < 2);
        checks.push({
            id: `thread-routes-${item.name}`,
            title: `Rotte verso reti Thread su ${item.name}`,
            status: ready ? "ok" : "info",
            detail: `accept_ra=${acceptRa}, accept_ra_rt_info_max_plen=${routeInfo}, forwarding=${forwarding ?? "?"}`,
            hint: ready
                ? undefined
                : `Serve solo per prese Thread dietro un border router di terzi: sysctl -w net.ipv6.conf.${item.name}.accept_ra=1 net.ipv6.conf.${item.name}.accept_ra_rt_info_max_plen=64 (vedi deploy/sysctl).`,
        });
    }

    // --- ports
    if (!options.bridgeRunning) {
        const matterFree = await udpPortFree(options.matterBridgePort, hasIpv6Kernel);
        checks.push({
            id: "port-matter",
            title: `Porta UDP ${options.matterBridgePort} (bridge Matter)`,
            status: matterFree ? "ok" : "fail",
            detail: matterFree ? "libera" : "già in uso da un altro programma",
            hint: matterFree
                ? undefined
                : "Alexa trova i dispositivi Matter solo sulla porta 5540: ferma l'altro programma Matter su questo host (ad esempio un altro bridge).",
        });
        if (options.wemoEnabled) {
            const ssdpFree = await udpPortFree(options.wemoSsdpPort, false, true);
            checks.push({
                id: "port-ssdp",
                title: `Porta UDP ${options.wemoSsdpPort} (SSDP per l'emulazione WeMo)`,
                status: ssdpFree ? "ok" : "warn",
                detail: ssdpFree ? "utilizzabile" : "non condivisibile con il programma che la usa",
            });
        }
    }
    const port80Busy = !(await tcpPortFree(80));
    checks.push({
        id: "port-80",
        title: "Porta TCP 80 sull'host",
        status: port80Busy ? "warn" : "ok",
        detail: port80Busy ? "in uso da un servizio su questo host" : "libera",
        hint: port80Busy
            ? "Più segnalazioni indicano che un servizio in ascolto sulla porta 80 dell'host del bridge fa fallire l'abbinamento con Alexa (errore GS014). Fermalo almeno durante l'abbinamento."
            : undefined,
    });

    // --- what is on the network
    const scanTimeout = options.scanTimeoutMs ?? 4000;
    const scan = options.scan ?? ((services, timeoutMs) => scanMdns({ services, timeoutMs }));
    let services: MdnsService[] = [];
    let scanError: string | undefined;
    try {
        services = await scan(Object.values(SERVICES), scanTimeout);
    } catch (error) {
        scanError = error instanceof Error ? error.message : String(error);
    }
    const localPrefixes = interfaces.flatMap(item =>
        item.entries.filter(entry => entry.family === "IPv6" && entry.cidr !== null).map(entry => prefixOf(entry.address)),
    );

    const operationalNodes = services
        .filter(service => service.service === SERVICES.operational)
        .map(service => ({
            instance: service.instance,
            host: service.host,
            addresses: service.addresses,
            likelyThread: looksLikeThread(service, localPrefixes),
        }));
    const commissionable = services
        .filter(service => service.service === SERVICES.commissionable)
        .map(service => ({
            name: service.txt.DN,
            discriminator: service.txt.D,
            vendorProduct: service.txt.VP,
            mode: service.txt.CM === "2" ? "finestra aperta da un altro controller" : service.txt.CM === "1" ? "abbinamento di fabbrica" : service.txt.CM,
            addresses: service.addresses,
        }));
    const threadBorderRouters = services
        .filter(service => service.service === SERVICES.thread)
        .map(service => ({
            name: service.instance,
            vendor: service.txt.vn,
            model: service.txt.mn,
            network: service.txt.nn,
            addresses: service.addresses,
        }));
    const amazonDevices = services
        .filter(service => service.service === SERVICES.amazon)
        .map(service => ({ name: service.txt.n ?? service.instance, addresses: service.addresses }));

    if (scanError !== undefined) {
        checks.push({ id: "mdns", title: "Ricerca mDNS", status: "warn", detail: `non riuscita: ${scanError}` });
    } else if (services.length === 0) {
        checks.push({
            id: "mdns",
            title: "Ricerca mDNS",
            status: "warn",
            detail: "nessun dispositivo ha risposto",
            hint: "Se in casa ci sono dispositivi Matter o Echo accesi, il traffico multicast non arriva a questo host: controlla isolamento dei client Wi-Fi (AP/client isolation), reti ospiti, VLAN separate, IGMP snooping e il firewall dell'host (UDP 5353).",
        });
    } else {
        checks.push({
            id: "mdns",
            title: "Ricerca mDNS",
            status: "ok",
            detail: `${operationalNodes.length} nodi Matter già abbinati, ${commissionable.length} in modalità di abbinamento, ${threadBorderRouters.length} border router Thread, ${amazonDevices.length} dispositivi Amazon`,
        });
    }

    // --- conclusions
    const threadNodes = operationalNodes.filter(node => node.likelyThread);
    if (services.length === 0) {
        conclusions.push(
            "La ricerca in rete non ha visto alcun dispositivo, quindi non si può dire se ci siano prese Matter, Echo o Thread border router: risolvi prima i controlli segnalati sopra e ripeti la diagnosi.",
        );
    } else if (threadBorderRouters.length === 0) {
        conclusions.push(
            "In rete non c'è alcun Thread border router. L'Echo Show 5 di prima generazione non ha la radio Thread: una presa Matter-over-Thread non può essere raggiunta né da Alexa né da questo bridge finché non aggiungi un border router (chiavetta Thread con OpenThread Border Router, oppure un hub Apple/Google/Echo che lo integra).",
        );
    } else {
        conclusions.push(
            `Trovati ${threadBorderRouters.length} Thread border router (${threadBorderRouters.map(router => router.vendor ?? router.name).join(", ")}). Le prese Thread già abbinate a quell'ecosistema si possono condividere con il bridge tramite un codice di abbinamento (multi-admin), senza Bluetooth.`,
        );
    }
    if (threadNodes.length > 0) {
        conclusions.push(
            `${threadNodes.length} dei nodi Matter visibili sembrano essere su Thread (indirizzo fuori dalla rete locale, annunciato da un border router). Un Echo senza Thread li controlla solo passando da quel border router, percorso che risulta poco affidabile: sono i candidati ideali da far gestire al bridge.`,
        );
    }
    if (commissionable.length > 0) {
        conclusions.push(
            `${commissionable.length} dispositivi Matter sono in modalità di abbinamento sulla rete IP e possono essere aggiunti subito con "meb pair <codice>".`,
        );
    }
    if (amazonDevices.length === 0 && services.length > 0) {
        conclusions.push(
            "Nessun dispositivo Amazon ha risposto alla ricerca: verifica che l'Echo sia sulla stessa rete (stesso router/SSID, non una rete ospiti) di questo host, altrimenti non potrà trovare il bridge.",
        );
    }
    conclusions.push(...bridgeConclusions(options.bridgeStatus));

    return {
        generatedAt: new Date().toISOString(),
        checks,
        operationalNodes,
        commissionable,
        threadBorderRouters,
        amazonDevices,
        conclusions,
    };
}

/** Conclusions drawn from the state of the running bridge. */
function bridgeConclusions(status: Record<string, unknown> | undefined): string[] {
    if (status === undefined) {
        return ['Il bridge non è in esecuzione su questo host: avvialo con "meb run" per completare la diagnosi.'];
    }
    const conclusions: string[] = [];
    const devices = (status.devices ?? []) as Array<{ name: string; reachable: boolean; lastError: string | null }>;
    const exposers = (status.exposers ?? {}) as { matter?: { commissioned?: boolean; fabrics?: unknown[] } };
    const sources = (status.sources ?? {}) as { matter?: { nodes?: Array<{ connection: string; networkTypes: string[] }> } };

    if (devices.length === 0) {
        conclusions.push('Il bridge non ha ancora dispositivi: abbina una presa con "meb pair <codice>" oppure prova prima con una presa virtuale (virtualDevices nella configurazione).');
    }
    const unreachable = devices.filter(device => !device.reachable);
    if (unreachable.length > 0) {
        conclusions.push(
            `Il bridge non raggiunge: ${unreachable.map(device => device.name).join(", ")}. Il problema è tra bridge e presa (alimentazione, Wi-Fi o Thread della presa), non lato Alexa.`,
        );
    } else if (devices.length > 0) {
        conclusions.push("Il bridge raggiunge tutte le sue prese: se Alexa non le comanda, il problema è tra l'Echo e il bridge.");
    }
    if (exposers.matter !== undefined && exposers.matter.commissioned === false) {
        conclusions.push('Il bridge Matter non è ancora abbinato ad Alexa: usa "meb bridge pairing" e aggiungilo dall\'app Alexa.');
    }
    const threadPlugs = (sources.matter?.nodes ?? []).filter(node => node.networkTypes.includes("thread"));
    if (threadPlugs.length > 0) {
        conclusions.push(`${threadPlugs.length} delle prese abbinate al bridge sono su Thread: restano raggiungibili solo finché un border router è acceso.`);
    }
    return conclusions;
}

/**
 * A Matter node on Thread is announced by a border router on the node's behalf: its address lies outside every
 * prefix of the local link and it has no link-local address there.
 */
function looksLikeThread(service: MdnsService, localPrefixes: string[]): boolean {
    const ipv6 = service.addresses.filter(address => address.includes(":"));
    if (ipv6.length === 0 || service.addresses.some(address => !address.includes(":"))) {
        return false;
    }
    return ipv6.every(address => !address.toLowerCase().startsWith("fe80") && !localPrefixes.includes(prefixOf(address)));
}

/** The first four groups of an IPv6 address, i.e. its /64 prefix, in a comparable form. */
function prefixOf(address: string): string {
    const [head = "", tail] = address.toLowerCase().split("%")[0]!.split("::");
    const headGroups = head.length > 0 ? head.split(":") : [];
    const tailGroups = tail !== undefined && tail.length > 0 ? tail.split(":") : [];
    const missing = tail === undefined ? 0 : Math.max(0, 8 - headGroups.length - tailGroups.length);
    const groups = [...headGroups, ...Array<string>(missing).fill("0"), ...tailGroups];
    return groups
        .slice(0, 4)
        .map(group => parseInt(group, 16).toString(16))
        .join(":");
}

async function sysctl(path: string): Promise<number | undefined> {
    try {
        const value = Number((await readFile(`/proc/sys/${path}`, "utf8")).trim());
        return Number.isFinite(value) ? value : undefined;
    } catch {
        return undefined;
    }
}

function ipv6Available(): Promise<boolean> {
    return new Promise(resolve => {
        const socket = createSocket("udp6");
        socket.once("error", () => resolve(false));
        socket.bind(0, "::", () => socket.close(() => resolve(true)));
    });
}

function udpPortFree(port: number, ipv6: boolean, reuse = false): Promise<boolean> {
    return new Promise(resolve => {
        const socket = createSocket({ type: ipv6 ? "udp6" : "udp4", reuseAddr: reuse });
        socket.once("error", () => resolve(false));
        socket.bind(port, () => socket.close(() => resolve(true)));
    });
}

function tcpPortFree(port: number): Promise<boolean> {
    return new Promise(resolve => {
        const server = createServer();
        server.once("error", (error: NodeJS.ErrnoException) => resolve(error.code !== "EADDRINUSE"));
        server.listen(port, () => server.close(() => resolve(true)));
    });
}
