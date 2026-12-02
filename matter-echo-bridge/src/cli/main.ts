#!/usr/bin/env node
import "./boot.js";
import { parseArgs } from "node:util";
import { AdminClient } from "../admin/AdminClient.js";
import { adminSocketPath, type BridgeConfig, configWarnings, loadConfig } from "../core/Config.js";
import { BridgeError, describeError } from "../core/errors.js";

/**
 * The `meb` command. `meb run` is the bridge itself; every other command talks to a running bridge through its
 * admin socket, or works on its own (`diagnose`, `selftest`, `simulate-plug`). Texts are in Italian.
 */

const HELP = `meb - Matter Echo Bridge

Uso: meb <comando> [opzioni]

Servizio
  run                          avvia il bridge (in primo piano; usa systemd o Docker per tenerlo attivo)
  status                       stato del bridge, dei dispositivi e dei collegamenti
  events [--level warn|error] [--limit N]
                               errori e problemi di comunicazione registrati

Prese (lato Matter, verso i dispositivi)
  discover [--timeout S]       cerca dispositivi Matter in modalità di abbinamento
  pair <codice> [--name NOME] [--timeout S] [--wifi-ssid SSID] [--thread]
                               abbina una presa al bridge (codice a 11/21 cifre o testo MT:...)
  nodes                        nodi Matter abbinati al bridge
  share <dispositivo>          apre una finestra di abbinamento sulla presa per un altro ecosistema
  unpair <nodo> [--force]      rimuove un nodo Matter dal bridge

Dispositivi esposti ad Alexa
  devices                      elenco dei dispositivi
  on|off|toggle <dispositivo>  comanda un dispositivo
  rename <dispositivo> <nome>  cambia il nome mostrato ad Alexa
  expose <dispositivo> matter|wemo|none
                               sceglie come il dispositivo viene mostrato ad Alexa
  remove <dispositivo> [--force] [--all]
                               disaccoppia la presa e la elimina dal bridge; per una presa multipla
                               serve --all, perché le uscite si disaccoppiano tutte insieme

Bridge Matter (lato Alexa)
  bridge pairing               codice e QR da inserire nell'app Alexa
  bridge open                  riapre l'abbinamento per 15 minuti (per aggiungere un altro controller)
  bridge reset --yes           azzera tutti gli abbinamenti del bridge con i controller

Diagnosi e prove
  diagnose                     controlla host e rete: IPv6, porte, mDNS, Thread, Echo
  selftest                     prova l'intera catena su una rete simulata, senza toccare la rete reale
  simulate-plug [--id ID] [--port P]
                               avvia una presa Matter virtuale sulla rete reale, per provare senza hardware
  config                       mostra la configurazione effettiva e gli avvisi

Opzioni comuni
  --data-dir DIR               directory dei dati (predefinita: $MEB_DATA_DIR o ~/.matter-echo-bridge)
  --config FILE                file di configurazione (predefinito: <data-dir>/config.json)
  --json                       stampa la risposta in JSON

Un <dispositivo> si indica con il nome, con l'id o con l'inizio dell'id.
Le password (Wi-Fi) non si passano mai sulla riga di comando: vengono chieste, oppure lette da MEB_WIFI_PASSWORD.
`;

interface Options {
    "data-dir"?: string;
    config?: string;
    json?: boolean;
    name?: string;
    timeout?: string;
    "wifi-ssid"?: string;
    thread?: boolean;
    force?: boolean;
    all?: boolean;
    yes?: boolean;
    level?: string;
    limit?: string;
    id?: string;
    port?: string;
    help?: boolean;
}

async function main(): Promise<number> {
    const { values, positionals } = parseArgs({
        allowPositionals: true,
        options: {
            "data-dir": { type: "string" },
            config: { type: "string" },
            json: { type: "boolean" },
            name: { type: "string" },
            timeout: { type: "string" },
            "wifi-ssid": { type: "string" },
            thread: { type: "boolean" },
            force: { type: "boolean" },
            all: { type: "boolean" },
            yes: { type: "boolean" },
            level: { type: "string" },
            limit: { type: "string" },
            id: { type: "string" },
            port: { type: "string" },
            help: { type: "boolean", short: "h" },
        },
    });
    const options = values as Options;
    const [command, ...args] = positionals;

    if (command === undefined || command === "help" || options.help) {
        process.stdout.write(HELP);
        return command === undefined && !options.help ? 1 : 0;
    }
    if (command === "version") {
        const { BRIDGE_VERSION } = await import("../app/version.js");
        console.log(BRIDGE_VERSION);
        return 0;
    }

    const config = await loadConfig({ path: options.config, dataDir: options["data-dir"] });
    const client = new AdminClient(adminSocketPath(config));
    const print = (value: unknown, human: () => void) => {
        if (options.json) {
            console.log(JSON.stringify(value, undefined, 2));
        } else {
            human();
        }
    };

    switch (command) {
        case "run":
            return run(config);

        case "config": {
            const warnings = configWarnings(config);
            print({ config, warnings }, () => {
                console.log(JSON.stringify(config, undefined, 2));
                for (const warning of warnings) {
                    console.log(`AVVISO: ${warning}`);
                }
            });
            return 0;
        }

        case "status": {
            const status = await client.get<Status>("/v1/status");
            print(status, () => printStatus(status));
            return 0;
        }

        case "devices": {
            const devices = await client.get<DeviceView[]>("/v1/devices");
            print(devices, () => printDevices(devices));
            return 0;
        }

        case "on":
        case "off":
        case "toggle": {
            const device = encodeURIComponent(requireArg(args[0], "il dispositivo"));
            const body = command === "toggle" ? { toggle: true } : { on: command === "on" };
            const result = await client.post<{ on: boolean }>(`/v1/devices/${device}/state`, body);
            print(result, () => console.log(`${args[0]}: ${result.on ? "ACCESO" : "SPENTO"}`));
            return 0;
        }

        case "rename": {
            const device = encodeURIComponent(requireArg(args[0], "il dispositivo"));
            const name = requireArg(args.slice(1).join(" ") || undefined, "il nuovo nome");
            const result = await client.patch<DeviceView>(`/v1/devices/${device}`, { name });
            print(result, () => console.log(`Rinominato in "${result.name}". Alexa può impiegare qualche minuto ad aggiornare il nome.`));
            return 0;
        }

        case "expose": {
            const device = encodeURIComponent(requireArg(args[0], "il dispositivo"));
            const channel = requireArg(args[1], "matter, wemo oppure none");
            if (!["matter", "wemo", "none"].includes(channel)) {
                throw new BridgeError("bad-request", "Il canale deve essere matter, wemo oppure none");
            }
            const result = await client.patch<DeviceView>(`/v1/devices/${device}`, { exposure: channel === "none" ? [] : [channel] });
            print(result, () => console.log(`"${result.name}" esposto tramite: ${result.exposure.join(", ") || "nessun canale (nascosto)"}`));
            return 0;
        }

        case "remove": {
            const device = encodeURIComponent(requireArg(args[0], "il dispositivo"));
            const query = new URLSearchParams();
            if (options.force) {
                query.set("force", "1");
            }
            if (options.all) {
                query.set("all", "1");
            }
            const suffix = query.size > 0 ? `?${query.toString()}` : "";
            const result = await client.delete<{ removed: string[] }>(`/v1/devices/${device}${suffix}`);
            print(result, () => console.log(`Rimosso: ${result.removed.join(", ")}`));
            return 0;
        }

        case "discover": {
            const timeout = positiveInt(options.timeout) ?? 8;
            console.error(`Ricerca di dispositivi Matter in modalità di abbinamento (${timeout} s)...`);
            const found = await client.get<Discovered[]>(`/v1/matter/discover?timeout=${timeout}`);
            print(found, () => {
                if (found.length === 0) {
                    console.log("Nessun dispositivo in modalità di abbinamento sulla rete IP.");
                    console.log("Una presa nuova di fabbrica è visibile solo via Bluetooth: abbinala prima con l'app del produttore o con un altro ecosistema e poi condividila con il bridge.");
                }
                for (const device of found) {
                    console.log(
                        `- ${device.deviceName ?? "(senza nome)"}  vendor/product ${device.vendorId ?? "?"}/${device.productId ?? "?"}  discriminator ${device.discriminator ?? "?"}  ${device.addresses.join(" ")}`,
                    );
                }
            });
            return 0;
        }

        case "pair": {
            const pairingCode = requireArg(args[0], "il codice di abbinamento della presa");
            const body: Record<string, unknown> = { pairingCode, timeoutSeconds: positiveInt(options.timeout) ?? 120 };
            if (options.name !== undefined) {
                body.name = options.name;
            }
            if (options["wifi-ssid"] !== undefined) {
                const password = process.env.MEB_WIFI_PASSWORD ?? (await promptHidden(`Password della rete Wi-Fi "${options["wifi-ssid"]}": `));
                body.wifi = { ssid: options["wifi-ssid"], password };
            }
            if (options.thread) {
                const dataset = process.env.MEB_THREAD_DATASET ?? (await promptHidden("Dataset operativo Thread (esadecimale): "));
                body.thread = { operationalDataset: dataset.trim() };
            }
            console.error("Abbinamento in corso (può richiedere fino a due minuti)...");
            const result = await client.post<PairResult>("/v1/matter/pair", body, 660_000);
            print(result, () => {
                console.log(`Abbinato il nodo ${result.nodeId}: ${result.vendorName ?? "?"} ${result.productName ?? "?"}, ${result.sourceKeys.length} presa/e comandabile/i.`);
                console.log('Controlla con "meb devices". Se Alexa ha già abbinato il bridge, la nuova presa comparirà tra i suoi dispositivi.');
            });
            return 0;
        }

        case "nodes": {
            const nodes = await client.get<NodeView[]>("/v1/matter/nodes");
            print(nodes, () => {
                if (nodes.length === 0) {
                    console.log("Nessun nodo Matter abbinato al bridge.");
                }
                for (const node of nodes) {
                    console.log(
                        `- nodo ${node.nodeId}  ${node.connection}  ${node.vendorName ?? "?"} ${node.productName ?? "?"}  rete: ${node.networkTypes.join("+") || "?"}  Matter ${node.specificationVersion ?? "?"}  fw ${node.softwareVersion ?? "?"}  ${node.addresses.join(" ")}`,
                    );
                }
            });
            return 0;
        }

        case "share": {
            const reference = requireArg(args[0], "il dispositivo o il nodo");
            const nodeId = await nodeIdOf(client, reference);
            const window = await client.post<{ manualPairingCode: string; qrPairingCode: string; timeoutSeconds: number }>(
                `/v1/matter/nodes/${encodeURIComponent(nodeId)}/share`,
                { timeoutSeconds: positiveInt(options.timeout) ?? 300 },
            );
            print(window, () => {
                console.log(`Finestra di abbinamento aperta per ${window.timeoutSeconds} secondi sul nodo ${nodeId}.`);
                console.log(`Codice: ${window.manualPairingCode}`);
                console.log(`QR:     ${window.qrPairingCode}`);
            });
            return 0;
        }

        case "unpair": {
            const nodeId = await nodeIdOf(client, requireArg(args[0], "il nodo o il dispositivo"));
            const result = await client.delete(`/v1/matter/nodes/${encodeURIComponent(nodeId)}${options.force ? "?force=1" : ""}`);
            print(result, () => console.log(`Nodo ${nodeId} rimosso dal bridge.`));
            return 0;
        }

        case "bridge": {
            const action = requireArg(args[0], "pairing, open oppure reset");
            if (action === "reset" && !options.yes) {
                throw new BridgeError("bad-request", "Il reset cancella l'abbinamento con Alexa: conferma con --yes");
            }
            const routes: Record<string, () => Promise<Pairing>> = {
                pairing: () => client.get<Pairing>("/v1/bridge/pairing"),
                open: () => client.post<Pairing>("/v1/bridge/open"),
                reset: () => client.post<Pairing>("/v1/bridge/reset"),
            };
            const route = routes[action];
            if (route === undefined) {
                throw new BridgeError("bad-request", "Azione sconosciuta: usa pairing, open oppure reset");
            }
            const pairing = await route();
            print(pairing, () => printPairing(pairing));
            return 0;
        }

        case "events": {
            const query = new URLSearchParams({ limit: String(positiveInt(options.limit) ?? 50) });
            if (options.level !== undefined) {
                query.set("level", options.level);
            }
            const events = await client.get<EventView[]>(`/v1/events?${query.toString()}`);
            print(events, () => {
                for (const event of events) {
                    console.log(`${event.ts}  ${event.level.toUpperCase().padEnd(5)} ${event.type}${event.deviceName ? ` [${event.deviceName}]` : ""}: ${event.message}`);
                }
                if (events.length === 0) {
                    console.log("Nessun evento registrato.");
                }
            });
            return 0;
        }

        case "diagnose":
            return diagnose(config, client, options.json ?? false);

        case "selftest": {
            const { runSelfTest } = await import("../sim/selftest.js");
            console.log("Prova dell'intera catena su rete simulata (nessun pacchetto esce da questo processo):");
            const steps = await runSelfTest(step => {
                if (!options.json) {
                    console.log(`  ${step.ok ? "OK  " : "FAIL"} ${step.name} (${step.ms} ms)${step.ok || !step.detail ? "" : `\n       ${step.detail}`}`);
                }
            });
            const ok = steps.length > 0 && steps.every(step => step.ok);
            if (options.json) {
                console.log(JSON.stringify({ ok, steps }, undefined, 2));
            } else {
                console.log(ok ? "Risultato: tutto funziona." : "Risultato: la prova è fallita al passo indicato.");
            }
            return ok ? 0 : 1;
        }

        case "simulate-plug":
            return simulatePlug(config, options.id ?? "virtuale", positiveInt(options.port) ?? 5560);

        default:
            throw new BridgeError("bad-request", `Comando sconosciuto "${command}". Usa "meb help".`);
    }
}

/** Runs the bridge until it is told to stop. */
async function run(config: BridgeConfig): Promise<number> {
    const { Environment } = await import("@matter/main");
    const { BridgeApp } = await import("../app/BridgeApp.js");
    const { AdminServer } = await import("../admin/AdminServer.js");
    const { configureLogging, createLog } = await import("../core/log.js");

    configureLogging({
        bridgeLevel: config.logging.level,
        matterLevel: config.logging.matterLevel,
        format: process.stdout.isTTY ? "ansi" : "plain",
    });
    const log = createLog("Cli");

    if (config.controller.ble) {
        try {
            // Optional package with native code; only needed to commission factory-new devices over Bluetooth.
            const moduleName = "@matter/nodejs-ble";
            await import(moduleName);
            Environment.default.vars.set("ble.enable", true);
        } catch (error) {
            log.error(`controller.ble is enabled but @matter/nodejs-ble cannot be loaded (${describeError(error)}). Install it with: npm install @matter/nodejs-ble@0.18.1`);
            return 1;
        }
    }

    // A second instance on the same data directory would fight the first for ports and files.
    const alreadyRunning = await new AdminClient(adminSocketPath(config)).get("/v1/status").then(
        () => true,
        () => false,
    );
    if (alreadyRunning) {
        log.error(`A bridge is already running on the data directory ${config.dataDir}`);
        return 1;
    }

    const app = new BridgeApp({ config });
    const admin = new AdminServer(app, adminSocketPath(config), createLog("Admin"));

    // A signal may arrive at any time, also in the middle of the start. The first one begins the shutdown; the
    // start then unwinds, and the process ends when the shutdown is complete.
    let stopping: Promise<number> | undefined;
    let finish: (code: number) => void = () => undefined;
    const finished = new Promise<number>(resolve => {
        finish = resolve;
    });
    const stop = (signal: string): void => {
        if (stopping !== undefined) {
            return;
        }
        log.info(`Received ${signal}, shutting down`);
        stopping = (async () => {
            try {
                await admin.stop();
                await app.stop();
                return 0;
            } catch (error) {
                log.error(`Shutdown failed: ${describeError(error)}`);
                return 1;
            }
        })();
        void stopping.then(finish);
    };
    for (const signal of ["SIGINT", "SIGTERM"] as const) {
        process.on(signal, () => stop(signal));
    }

    try {
        await app.start();
        await admin.start();
    } catch (error) {
        if (stopping === undefined) {
            log.error(`The bridge could not start: ${describeError(error)}`);
            await admin.stop().catch(() => undefined);
            await app.stop().catch(() => undefined);
            return 1;
        }
    }
    if (stopping !== undefined) {
        // The signal came during the start. Whatever the start still opened after the shutdown ran is closed here.
        const code = await stopping;
        await admin.stop().catch(() => undefined);
        await app.stop().catch(() => undefined);
        return code;
    }
    log.info('Bridge ready. Use "meb status" and "meb bridge pairing" from another terminal.');
    return finished;
}

async function diagnose(config: BridgeConfig, client: AdminClient, json: boolean): Promise<number> {
    const { runDiagnostics } = await import("../diagnostics/NetworkDiagnostics.js");
    let bridgeStatus: Record<string, unknown> | undefined;
    try {
        bridgeStatus = await client.get<Record<string, unknown>>("/v1/status");
    } catch {
        bridgeStatus = undefined;
    }
    if (!json) {
        console.error("Analisi dell'host e della rete in corso (circa 5 secondi)...");
    }
    const report = await runDiagnostics({
        matterBridgePort: config.matterBridge.port,
        wemoEnabled: config.wemo.enabled,
        wemoSsdpPort: config.wemo.ssdpPort,
        bridgeRunning: bridgeStatus !== undefined,
        bridgeStatus,
    });
    if (json) {
        console.log(JSON.stringify(report, undefined, 2));
    } else {
        const marks = { ok: "OK   ", info: "INFO ", warn: "AVVISO", fail: "ERRORE" } as const;
        console.log("\nControlli");
        for (const check of report.checks) {
            console.log(`  [${marks[check.status]}] ${check.title}: ${check.detail}`);
            if (check.hint !== undefined) {
                console.log(`           -> ${check.hint}`);
            }
        }
        const section = (title: string, lines: string[]) => {
            console.log(`\n${title}${lines.length === 0 ? ": nessuno" : ""}`);
            for (const line of lines) {
                console.log(`  - ${line}`);
            }
        };
        section(
            "Nodi Matter già abbinati visibili in rete",
            report.operationalNodes.map(node => `${node.instance}  ${node.host ?? ""}  ${node.addresses.join(" ")}${node.likelyThread ? "  (probabilmente Thread)" : ""}`),
        );
        section(
            "Dispositivi Matter in modalità di abbinamento",
            report.commissionable.map(device => `${device.name ?? "(senza nome)"}  D=${device.discriminator ?? "?"}  VP=${device.vendorProduct ?? "?"}  ${device.mode ?? ""}  ${device.addresses.join(" ")}`),
        );
        section(
            "Thread border router",
            report.threadBorderRouters.map(router => `${router.name}  ${router.vendor ?? ""} ${router.model ?? ""}  rete "${router.network ?? "?"}"  ${router.addresses.join(" ")}`),
        );
        section("Dispositivi Amazon (Echo, Fire TV)", report.amazonDevices.map(device => `${device.name}  ${device.addresses.join(" ")}`));
        console.log("\nConclusioni");
        for (const conclusion of report.conclusions) {
            console.log(`  * ${conclusion}`);
        }
    }
    return report.checks.some(check => check.status === "fail") ? 1 : 0;
}

/** Runs a simulated Matter plug on the real network until interrupted. */
async function simulatePlug(config: BridgeConfig, id: string, port: number): Promise<number> {
    const { Environment } = await import("@matter/main");
    const { join } = await import("node:path");
    const { SimulatedPlug } = await import("../sim/SimulatedPlug.js");
    const { configureLogging } = await import("../core/log.js");
    configureLogging({ bridgeLevel: "info", matterLevel: "notice", format: process.stdout.isTTY ? "ansi" : "plain" });
    if (!/^[A-Za-z0-9_-]{1,24}$/.test(id)) {
        throw new BridgeError("bad-request", "L'id della presa virtuale può contenere solo lettere, cifre, - e _");
    }
    // Its own storage, so it never mixes with the bridge's Matter data.
    Environment.default.vars.set("storage.path", join(config.dataDir, `simulated-plug-${id}`));
    const plug = await SimulatedPlug.create({ environment: Environment.default, id: `sim-${id}`, productName: `Presa virtuale ${id}`, port });
    plug.onChange((_socket, on) => console.log(`Presa virtuale ${id}: ${on ? "ACCESA" : "SPENTA"}`));
    console.log(`Presa Matter virtuale "${id}" in rete sulla porta UDP ${port}.`);
    console.log(`Codice di abbinamento: ${plug.manualPairingCode}`);
    console.log(`Abbinala al bridge con:  meb pair ${plug.manualPairingCode} --name "Presa virtuale"`);
    console.log("Ctrl+C per spegnerla.");
    await new Promise<void>(resolve => {
        process.once("SIGINT", resolve);
        process.once("SIGTERM", resolve);
    });
    await plug.powerOff();
    return 0;
}

interface DeviceView {
    id: string;
    name: string;
    kind?: string;
    source?: string;
    exposure: string[];
    on: boolean | null;
    reachable: boolean;
    lastError?: string | null;
}

interface NodeView {
    nodeId: string;
    connection: string;
    vendorName?: string;
    productName?: string;
    softwareVersion?: string;
    specificationVersion?: string;
    networkTypes: string[];
    addresses: string[];
    sourceKeys: string[];
}

interface Discovered {
    deviceName?: string;
    vendorId?: number;
    productId?: number;
    discriminator?: number;
    addresses: string[];
}

interface PairResult {
    nodeId: string;
    sourceKeys: string[];
    vendorName?: string;
    productName?: string;
}

interface Pairing {
    manualPairingCode: string;
    qrPairingCode: string;
    qrText: string;
    windowOpen: boolean;
    fabrics: Array<{ label: string; ecosystem?: string; rootVendorId: number }>;
}

interface EventView {
    ts: string;
    level: string;
    type: string;
    message: string;
    deviceName?: string;
}

interface Status {
    version: string;
    uptimeSeconds: number;
    dataDir: string;
    devices: DeviceView[];
    commands: { ok: number; failed: number; lastDurationMs?: number; maxDurationMs: number };
    events: { info: number; warn: number; error: number };
    sources: { matter?: { port: number; nodes: NodeView[] } };
    exposers: {
        matter?: { port: number; commissioned: boolean; fabrics: Pairing["fabrics"] };
        wemo?: { address: string; searchesAnswered: number; clients: Array<{ address: string; lastSeen: string }> };
    };
}

function printStatus(status: Status): void {
    console.log(`Matter Echo Bridge ${status.version}, attivo da ${formatDuration(status.uptimeSeconds)}, dati in ${status.dataDir}`);
    const matter = status.exposers.matter;
    if (matter !== undefined) {
        const peers = matter.fabrics.map(fabric => fabric.ecosystem ?? (fabric.label || `vendor ${fabric.rootVendorId}`)).join(", ");
        console.log(
            `Bridge Matter (UDP ${matter.port}): ${matter.commissioned ? `abbinato a ${matter.fabrics.length} controller (${peers})` : 'non ancora abbinato - usa "meb bridge pairing"'}`,
        );
    }
    const wemo = status.exposers.wemo;
    if (wemo !== undefined) {
        console.log(`Emulazione WeMo (${wemo.address}): ${wemo.searchesAnswered} ricerche servite, client visti: ${wemo.clients.map(client => client.address).join(", ") || "nessuno"}`);
    }
    const nodes = status.sources.matter?.nodes ?? [];
    console.log(`Controller Matter: ${nodes.length} nodi abbinati, ${nodes.filter(node => node.connection === "connected").length} collegati`);
    console.log(`Comandi: ${status.commands.ok} riusciti, ${status.commands.failed} falliti${status.commands.lastDurationMs !== undefined ? `, ultimo in ${status.commands.lastDurationMs} ms` : ""}`);
    console.log(`Eventi: ${status.events.warn} avvisi, ${status.events.error} errori (dettagli con "meb events")`);
    console.log("");
    printDevices(status.devices);
}

function printDevices(devices: DeviceView[]): void {
    if (devices.length === 0) {
        console.log('Nessun dispositivo. Abbina una presa con "meb pair <codice>".');
        return;
    }
    const rows = devices.map(device => [
        device.id,
        device.name,
        device.on === null ? "?" : device.on ? "ACCESO" : "spento",
        device.reachable ? "raggiungibile" : "NON RAGGIUNGIBILE",
        device.exposure.join("+") || "nascosto",
        device.lastError ?? "",
    ]);
    const header = ["ID", "NOME", "STATO", "COLLEGAMENTO", "ESPOSTO", "ULTIMO ERRORE"];
    const widths = header.map((title, column) => Math.max(title.length, ...rows.map(row => (row[column] ?? "").length)));
    for (const row of [header, ...rows]) {
        console.log(row.map((cell, column) => (cell ?? "").padEnd(widths[column] ?? 0)).join("  ").trimEnd());
    }
}

function printPairing(pairing: Pairing): void {
    if (pairing.fabrics.length > 0) {
        console.log(`Il bridge è abbinato a: ${pairing.fabrics.map(fabric => fabric.ecosystem ?? (fabric.label || `vendor ${fabric.rootVendorId}`)).join(", ")}`);
    }
    if (!pairing.windowOpen) {
        console.log(
            pairing.fabrics.length > 0
                ? 'L\'abbinamento è chiuso. Per aggiungere un altro controller esegui "meb bridge open".'
                : 'L\'abbinamento è scaduto senza che nessun controller si collegasse. Riaprilo con "meb bridge open".',
        );
        return;
    }
    console.log("Nell'app Alexa: Dispositivi > + > Aggiungi dispositivo > Altro > Matter, poi inquadra il QR o scegli il codice numerico.");
    console.log("Alexa avviserà che il dispositivo non è certificato: è normale per un bridge fatto in casa, conferma.");
    console.log(pairing.qrText);
    console.log(`Codice numerico: ${pairing.manualPairingCode}`);
    console.log(`Testo del QR:    ${pairing.qrPairingCode}`);
    console.log("Tratta questi codici come una password finché l'abbinamento è aperto.");
}

/** Resolves a device name, device id or node id to the Matter node id. */
async function nodeIdOf(client: AdminClient, reference: string): Promise<string> {
    const nodes = await client.get<NodeView[]>("/v1/matter/nodes");
    if (nodes.some(node => node.nodeId === reference)) {
        return reference;
    }
    const status = await client.get<{ devices: Array<DeviceView & { sourceKey?: string }> }>("/v1/status");
    const wanted = reference.toLowerCase();
    const device = status.devices.find(candidate => candidate.id === reference || candidate.name.toLowerCase() === wanted);
    const matches = device === undefined ? [] : nodes.filter(node => node.sourceKeys.some(key => key === device.sourceKey));
    if (matches.length !== 1) {
        throw new BridgeError("device-not-found", `Nessun nodo Matter corrisponde a "${reference}". Vedi "meb nodes".`);
    }
    return matches[0]!.nodeId;
}

function requireArg(value: string | undefined, what: string): string {
    if (value === undefined || value.trim().length === 0) {
        throw new BridgeError("bad-request", `Manca ${what}. Usa "meb help".`);
    }
    return value;
}

function positiveInt(value: string | undefined): number | undefined {
    return value !== undefined && /^\d+$/.test(value) && Number(value) > 0 ? Number(value) : undefined;
}

function formatDuration(seconds: number): string {
    const days = Math.floor(seconds / 86400);
    const hours = Math.floor((seconds % 86400) / 3600);
    const minutes = Math.floor((seconds % 3600) / 60);
    return days > 0 ? `${days} g ${hours} h` : hours > 0 ? `${hours} h ${minutes} min` : `${minutes} min ${seconds % 60} s`;
}

let pipedInput: Promise<string[]> | undefined;

/** The next line of a non-interactive standard input, or `undefined` when it is exhausted. */
async function readPipedLine(): Promise<string | undefined> {
    pipedInput ??= (async () => {
        const chunks: Buffer[] = [];
        for await (const chunk of process.stdin) {
            chunks.push(chunk as Buffer);
        }
        const text = Buffer.concat(chunks).toString("utf8");
        return text.length === 0 ? [] : text.replace(/\r?\n$/, "").split(/\r?\n/);
    })();
    return (await pipedInput).shift();
}

/** Asks for a secret on the terminal without echoing it. From a pipe it reads one line. */
function promptHidden(question: string): Promise<string> {
    return new Promise((resolve, reject) => {
        const { stdin, stderr } = process;
        stderr.write(question);
        let value = "";
        if (!stdin.isTTY) {
            // From a pipe: take exactly one line and leave the rest for the next prompt. No input is an error,
            // not an empty secret.
            readPipedLine().then(line => {
                if (line === undefined) {
                    reject(new BridgeError("bad-request", "Nessun valore fornito: l'input è terminato prima della risposta"));
                } else {
                    resolve(line);
                }
            }, reject);
            return;
        }
        stdin.setRawMode(true);
        stdin.resume();
        stdin.setEncoding("utf8");
        const onData = (chunk: string) => {
            for (const char of chunk) {
                if (char === "\r" || char === "\n") {
                    stdin.setRawMode(false);
                    stdin.pause();
                    stdin.off("data", onData);
                    stderr.write("\n");
                    resolve(value);
                    return;
                }
                if (char === "\u0003") {
                    stdin.setRawMode(false);
                    stderr.write("\n");
                    reject(new BridgeError("bad-request", "Interrotto"));
                    return;
                }
                if (char === "\u007f" || char === "\b") {
                    value = value.slice(0, -1);
                } else {
                    value += char;
                }
            }
        };
        stdin.on("data", onData);
    });
}

/** Italian one-line explanations of the error codes the bridge reports; the detail that follows is in English. */
const ERROR_SUMMARIES: Partial<Record<BridgeError["code"], string>> = {
    "device-not-found": "dispositivo o nodo non trovato.",
    "device-unreachable": "il dispositivo non è raggiungibile in questo momento.",
    "command-timeout": "il dispositivo non ha confermato il comando in tempo.",
    "command-failed": "il comando non è riuscito.",
    "pairing-failed": "abbinamento non riuscito. Controlla che la presa sia in modalità di abbinamento, sulla stessa rete, e che il codice sia corretto.",
    "source-unavailable": "il bridge, o la funzione richiesta, non è attivo.",
    "config-invalid": "configurazione non valida.",
    conflict: "l'operazione è in conflitto con lo stato attuale (per rimuovere una presa multipla usa --all; per nascondere una sola uscita usa \"meb expose <nome> none\").",
    unauthorized: "permessi insufficienti.",
};

main().then(
    code => {
        process.exitCode = code;
        // matter.js keeps timers alive after one-shot commands; the work is done, so leave.
        if (process.argv[2] !== "run") {
            setImmediate(() => process.exit(code));
        }
    },
    error => {
        if (error instanceof BridgeError) {
            const summary = ERROR_SUMMARIES[error.code];
            console.error(summary === undefined ? `Errore: ${error.message}` : `Errore: ${summary}\n  Dettaglio: ${error.message}`);
        } else if ((error as { code?: string }).code?.startsWith("ERR_PARSE_ARGS")) {
            console.error(`Errore: ${(error as Error).message}. Usa "meb help".`);
        } else {
            console.error(`Errore inatteso: ${describeError(error)}`);
        }
        process.exit(1);
    },
);
