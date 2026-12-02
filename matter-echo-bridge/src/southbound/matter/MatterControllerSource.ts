import { type Endpoint, type Environment, Seconds, ServerNode } from "@matter/main";
import { BasicInformationClient } from "@matter/main/behaviors/basic-information";
import { BridgedDeviceBasicInformationClient } from "@matter/main/behaviors/bridged-device-basic-information";
import { DescriptorClient } from "@matter/main/behaviors/descriptor";
import { GeneralDiagnosticsClient } from "@matter/main/behaviors/general-diagnostics";
import { OnOffClient } from "@matter/main/behaviors/on-off";
import { ManualPairingCodeCodec, QrPairingCodeCodec, StatusResponseError } from "@matter/main/types";
import { type ClientNode, ControllerBehavior, NetworkClient, NodeConnectionState, type Peers } from "@matter/main/node";
import type { EventLog } from "../../core/EventLog.js";
import { withDeadline } from "../../core/BridgeCore.js";
import { BridgeError, describeError, DeviceUnreachableError } from "../../core/errors.js";
import type { Log } from "../../core/log.js";
import type { DeviceInfo, DeviceKind, SourceDevice } from "../../core/types.js";
import type { DeviceSource, ForgetOptions, SourceSink } from "../DeviceSource.js";

export interface MatterControllerOptions {
    /** The matter.js environment that provides network, storage and crypto. */
    environment: Environment;
    log: Log;
    eventLog: EventLog;
    /** Label the bridge's fabric shows in other ecosystems' "connected services" lists. */
    fabricLabel: string;
    /**
     * UDP port of the controller node. It must differ from the bridge node's port (5540), which Alexa requires for
     * the bridge.
     */
    port: number;
    /** Announce and connect over IPv4 as well as IPv6. */
    ipv4?: boolean;
    /**
     * Upper bound in seconds for the interval at which a device must report even when nothing changed. A lower value
     * detects a vanished device sooner at the cost of more traffic. Unset lets matter.js choose per device.
     */
    subscribeMaxIntervalSeconds?: number;
    /** Use Bluetooth LE for commissioning when the BLE module is installed. */
    ble?: boolean;
    /**
     * The setup passcode and discriminator of the bridge's own Matter node, if it runs. The controller refuses to
     * pair with it and leaves it out of discovery results: a bridge that controls itself would expose its own
     * devices to itself without end.
     */
    ownBridge?: () => OwnBridgeSetup | undefined;
}

/** What identifies the bridge's own Matter node among the devices in pairing mode. */
export interface OwnBridgeSetup {
    passcode: number;
    discriminator: number;
    vendorId: number;
    productId: number;
}

/** How to find and authenticate a device that is in pairing mode. */
export interface PairingRequest {
    /** The 11 or 21 digit manual code or the "MT:" QR payload printed on the device or shown by another ecosystem. */
    pairingCode?: string;
    /** Alternative to {@link pairingCode}: the numeric setup passcode, with the discriminator if known. */
    passcode?: number;
    discriminator?: number;
    /** Name for the device. A unit with several sockets gets the name with a running number. */
    name?: string;
    /** How long to look for the device and establish the secure session. */
    timeoutSeconds?: number;
    /** Wi-Fi network to give a factory-new Wi-Fi device over Bluetooth. Never stored or logged. */
    wifi?: { ssid: string; password: string };
    /** Thread network to give a factory-new Thread device over Bluetooth. Never stored or logged. */
    thread?: { networkName?: string; operationalDataset: string };
}

export interface PairingResult {
    nodeId: string;
    /** Source keys of the switchable units found on the node. */
    sourceKeys: string[];
    vendorName?: string;
    productName?: string;
}

/** A device seen in pairing mode on the network. */
export interface DiscoveredDevice {
    deviceName?: string;
    vendorId?: number;
    productId?: number;
    deviceType?: number;
    discriminator?: number;
    /** 1 = factory pairing window, 2 = window opened by another controller (multi-admin). */
    commissioningMode?: number;
    addresses: string[];
}

export interface MatterNodeSummary {
    nodeId: string;
    connection: "connected" | "disconnected" | "reconnecting" | "waiting-for-discovery";
    vendorName?: string;
    productName?: string;
    serialNumber?: string;
    softwareVersion?: string;
    /** Matter specification version the device implements, e.g. "1.4.0". */
    specificationVersion?: string;
    /** Network interfaces the device reports, e.g. "wifi", "thread", "ethernet". */
    networkTypes: string[];
    addresses: string[];
    sourceKeys: string[];
}

interface TrackedUnit {
    sourceKey: string;
    endpoint: Endpoint;
    observers: Array<() => void>;
}

interface TrackedNode {
    peer: ClientNode;
    nodeId: string;
    units: Map<string, TrackedUnit>;
    observers: Array<() => void>;
    reachable: boolean;
    preferredName?: string;
}

type CommissionOptions = Parameters<Peers["commission"]>[0];

const SOURCE_KIND = "matter";

/** How long an old node with the identity of a newly paired unit gets to prove that it is still alive. */
const TWIN_PROBE_TIMEOUT_MS = 3000;

/** How long a node gets to confirm that it left the fabric. */
const UNPAIR_TIMEOUT_MS = 15_000;

/** Matter device types that are lights; everything else with an On/Off cluster is presented as a plug. */
const LIGHT_DEVICE_TYPES = new Set([0x0100, 0x0101, 0x010c, 0x010d]);

/** Device types that carry an On/Off cluster as a client or as infrastructure, never as a switchable load. */
const NON_LOAD_DEVICE_TYPES = new Set([0x000e /* aggregator */, 0x0016 /* root */]);

/**
 * The bridge's own Matter controller.
 *
 * It commissions plugs into a fabric the bridge owns, keeps a subscription to each of them and reports every
 * endpoint that has an On/Off cluster as a switchable unit. Devices behind another vendor's Matter bridge are
 * handled the same way. matter.js maintains the sessions: it reconnects after outages, follows address changes
 * through mDNS and restores the device structure from its cache while a device is offline.
 */
export class MatterControllerSource implements DeviceSource {
    readonly kind = SOURCE_KIND;
    readonly #options: MatterControllerOptions;
    readonly #log: Log;
    readonly #nodes = new Map<string, TrackedNode>();
    #controller: ServerNode | undefined;
    #sink: SourceSink | undefined;
    #pairing = false;

    constructor(options: MatterControllerOptions) {
        this.#options = options;
        this.#log = options.log;
    }

    async start(sink: SourceSink): Promise<void> {
        if (this.#controller !== undefined) {
            throw new BridgeError("conflict", "The Matter controller is already running");
        }
        this.#sink = sink;
        const { environment, fabricLabel, port, ble, ipv4 } = this.#options;

        const controller = await ServerNode.create(ServerNode.RootEndpoint.with(ControllerBehavior), {
            id: "controller",
            environment,
            // The controller is never commissioned by anyone; it only commissions others.
            commissioning: { enabled: false },
            network: { port, ipv4: ipv4 ?? true, ble: false },
            controller: { adminFabricLabel: fabricLabel.slice(0, 32), ble: ble ?? false },
        });
        this.#controller = controller;

        // Peers restored from storage are tracked before the node goes online, so their cached structure and last
        // known state are reported right away, even for a device that is switched off at the moment.
        for (const peer of controller.peers.commissioned) {
            this.#track(peer);
        }
        await controller.start();
        this.#log.info(`Matter controller online on UDP port ${port} with ${this.#nodes.size} paired node(s)`);
    }

    async stop(): Promise<void> {
        const controller = this.#controller;
        this.#controller = undefined;
        for (const node of this.#nodes.values()) {
            this.#release(node);
        }
        this.#nodes.clear();
        if (controller !== undefined) {
            await controller.close();
        }
    }

    async setOnOff(sourceKey: string, on: boolean, signal?: AbortSignal): Promise<void> {
        const unit = this.#unit(sourceKey);
        const commands = unit.endpoint.commandsOf(OnOffClient);
        // matter.js abandons the invocation, retransmissions included, when the signal aborts.
        const context = signal === undefined ? undefined : { abort: signal };
        try {
            if (on) {
                await commands.on(undefined, context);
            } else {
                await commands.off(undefined, context);
            }
        } catch (error) {
            if (error instanceof StatusResponseError) {
                // The device answered, so it is reachable; it just refused.
                throw new BridgeError("command-failed", `The device answered with status "${error.id}"`, { cause: error });
            }
            throw new DeviceUnreachableError(`node ${sourceKey}`, describeError(error), { cause: error });
        }
    }

    async forget(sourceKey: string, options: ForgetOptions): Promise<void> {
        const node = this.#nodeOf(sourceKey);
        if (node === undefined) {
            throw new BridgeError("device-not-found", `The Matter controller has no device "${sourceKey}"`);
        }
        await this.unpairNode(node.nodeId, options);
    }

    unitOf(sourceKey: string): string[] {
        return [...(this.#nodeOf(sourceKey)?.units.keys() ?? [])];
    }

    /**
     * Removes a node from the bridge's fabric.
     *
     * The device is told to drop the fabric, which fails when it is unreachable. With `force` the local pairing is
     * then deleted anyway; the device keeps the stale fabric until it is factory reset.
     */
    async unpairNode(nodeId: string, options: ForgetOptions): Promise<void> {
        const node = this.#nodes.get(nodeId);
        if (node === undefined) {
            throw new BridgeError("device-not-found", `No paired Matter node ${nodeId}`);
        }
        const sourceKeys = [...node.units.keys()];
        const connected = node.peer.lifecycle.connectionState === NodeConnectionState.Connected;
        try {
            if (options.localOnly) {
                throw new Error("only the local record is to be deleted");
            }
            if (!connected && options.force) {
                throw new Error("the node is not connected");
            }
            // Without a deadline this would wait for as long as matter.js keeps trying to reach the node.
            await withDeadline(node.peer.decommission(), UNPAIR_TIMEOUT_MS, () => new Error("no answer in time"));
        } catch (error) {
            if (!options.force && !options.localOnly) {
                throw new DeviceUnreachableError(
                    `node ${nodeId}`,
                    "it could not be told to leave the fabric; retry when it is online or use force",
                    { cause: error },
                );
            }
            this.#log.warn(`Node ${nodeId} was not told to leave the fabric (${describeError(error)}); deleting it locally`);
            await node.peer.delete();
        }
        this.#release(node);
        this.#nodes.delete(nodeId);
        for (const sourceKey of sourceKeys) {
            this.#sink?.deviceGone(sourceKey, { forget: true });
        }
        this.#options.eventLog.record({
            level: "info",
            type: "node-unpaired",
            message: `Matter node ${nodeId} removed from the bridge's fabric`,
        });
    }

    /** Lists devices that are in pairing mode on the local network right now. */
    async discover(timeoutSeconds: number): Promise<DiscoveredDevice[]> {
        const controller = this.#requireController();
        const found = await controller.peers.discover({ timeout: Seconds(timeoutSeconds) });
        const own = this.#options.ownBridge?.();
        return found
            .filter(node => {
                const { discriminator, vendorId, productId } = node.state.commissioning;
                return !(
                    own !== undefined &&
                    discriminator === own.discriminator &&
                    Number(vendorId) === own.vendorId &&
                    productId === own.productId
                );
            })
            .map(node => {
                const commissioning = node.state.commissioning;
                return {
                    deviceName: commissioning.deviceName,
                    vendorId: commissioning.vendorId === undefined ? undefined : Number(commissioning.vendorId),
                    productId: commissioning.productId,
                    deviceType: commissioning.deviceType === undefined ? undefined : Number(commissioning.deviceType),
                    discriminator: commissioning.discriminator,
                    commissioningMode: commissioning.commissioningMode,
                    addresses: (commissioning.addresses ?? []).flatMap(address =>
                        "ip" in address ? [`${address.ip}:${address.port}`] : [],
                    ),
                };
            });
    }

    /**
     * Commissions a device into the bridge's fabric.
     *
     * The device must be in pairing mode: factory new, or with a pairing window opened from the ecosystem that
     * already controls it (multi-admin). A device that is already on the IP network is found through mDNS and needs
     * no Bluetooth and no network credentials.
     */
    async pair(request: PairingRequest): Promise<PairingResult> {
        const controller = this.#requireController();
        if (this.#pairing) {
            throw new BridgeError("conflict", "Another pairing is in progress");
        }
        const identification = pairingIdentification(request);
        const own = this.#options.ownBridge?.();
        if (own !== undefined && passcodeOf(identification) === own.passcode) {
            throw new BridgeError(
                "bad-request",
                "This is the setup code of the bridge itself. It belongs in the Alexa app; to add a plug use the code of the plug.",
            );
        }
        this.#pairing = true;
        try {
            let peer: ClientNode;
            try {
                const shared = {
                    timeout: Seconds(request.timeoutSeconds ?? 120),
                    ...(request.wifi !== undefined
                        ? { wifiNetwork: { wifiSsid: request.wifi.ssid, wifiCredentials: request.wifi.password } }
                        : {}),
                    ...(request.thread !== undefined
                        ? {
                              threadNetwork: {
                                  // Without a name the device joins by dataset alone.
                                  networkName: request.thread.networkName || undefined,
                                  operationalDataset: request.thread.operationalDataset,
                              },
                          }
                        : {}),
                };
                const options: CommissionOptions =
                    "pairingCode" in identification
                        ? { ...shared, pairingCode: identification.pairingCode }
                        : identification.discriminator === undefined
                          ? { ...shared, passcode: identification.passcode }
                          : { ...shared, passcode: identification.passcode, discriminator: identification.discriminator };
                peer = await controller.peers.commission(options);
            } catch (error) {
                const reason = describeError(error);
                this.#options.eventLog.record({ level: "error", type: "pairing-failed", message: reason });
                throw new BridgeError("pairing-failed", `Pairing failed: ${reason}`, { cause: error });
            }

            await this.#retireDeadTwins(peer);
            const node = this.#track(peer, request.name);
            // Commissioning ends before the first subscription is up; wait for it so the caller gets a device that
            // is reachable and whose state is known.
            await this.#waitConnected(node, 15_000);
            const basic = peer.maybeStateOf(BasicInformationClient);
            this.#options.eventLog.record({
                level: "info",
                type: "pairing-ok",
                message: `Paired Matter node ${node.nodeId} (${basic?.vendorName ?? "?"} ${basic?.productName ?? "?"}) with ${node.units.size} switchable unit(s)`,
            });
            return {
                nodeId: node.nodeId,
                sourceKeys: [...node.units.keys()],
                vendorName: basic?.vendorName,
                productName: basic?.productName,
            };
        } finally {
            this.#pairing = false;
        }
    }

    /**
     * Opens a pairing window on a paired node so that another ecosystem can be added next to the bridge, and
     * returns the codes to enter there. This is also the way back: share the plug with Alexa directly, then unpair
     * it from the bridge.
     */
    async openPairingWindow(
        nodeId: string,
        timeoutSeconds = 300,
    ): Promise<{ manualPairingCode: string; qrPairingCode: string; timeoutSeconds: number }> {
        const node = this.#nodes.get(nodeId);
        if (node === undefined) {
            throw new BridgeError("device-not-found", `No paired Matter node ${nodeId}`);
        }
        try {
            const window = await node.peer.openEnhancedCommissioningWindow(Seconds(timeoutSeconds));
            return {
                manualPairingCode: window.manualPairingCode,
                qrPairingCode: window.qrPairingCode,
                timeoutSeconds,
            };
        } catch (error) {
            throw new DeviceUnreachableError(`node ${nodeId}`, `could not open a pairing window: ${describeError(error)}`, {
                cause: error,
            });
        }
    }

    /**
     * Resolves once every paired node is connected, or after `timeoutMs`. Used at startup so that devices are first
     * shown to Alexa with their real state instead of flickering through "unreachable".
     */
    async waitUntilSettled(timeoutMs: number, cancelled?: () => boolean): Promise<void> {
        const deadline = Date.now() + timeoutMs;
        while (Date.now() < deadline && !cancelled?.()) {
            const pending = [...this.#nodes.values()].some(
                node => node.peer.lifecycle.connectionState !== NodeConnectionState.Connected,
            );
            if (!pending) {
                return;
            }
            await new Promise(resolve => setTimeout(resolve, 100));
        }
    }

    /**
     * A unit that was factory reset and paired again shows up as a new node while its old node is still on the
     * books. Before the new node is announced, every tracked node with the same physical identity is asked for a
     * sign of life; one that stays silent is reported unreachable, which lets the core recognise the new node as
     * the same device. A node that answers is a different unit and is left alone.
     */
    async #retireDeadTwins(fresh: ClientNode): Promise<void> {
        const identity = unitIdentityOf(fresh);
        if (identity === undefined) {
            return;
        }
        for (const node of this.#nodes.values()) {
            if (node.peer === fresh || unitIdentityOf(node.peer) !== identity) {
                continue;
            }
            if (await this.#answers(node, TWIN_PROBE_TIMEOUT_MS)) {
                continue;
            }
            this.#log.info(`Node ${node.nodeId} has the identity of the newly paired unit and no longer answers`);
            node.reachable = false;
            for (const unit of node.units.values()) {
                this.#sink?.deviceState(unit.sourceKey, { reachable: false });
            }
        }
    }

    /** Whether a node answers a fresh read within `timeoutMs`. */
    async #answers(node: TrackedNode, timeoutMs: number): Promise<boolean> {
        if (node.peer.lifecycle.connectionState !== NodeConnectionState.Connected) {
            return false;
        }
        const abort = new AbortController();
        try {
            await withDeadline(
                node.peer.getStateOf(BasicInformationClient, ["nodeLabel"], { abort: abort.signal, includeKnownVersions: true }),
                timeoutMs,
                () => {
                    abort.abort(new Error("probe deadline passed"));
                    return new Error("no answer");
                },
            );
            return true;
        } catch {
            return false;
        }
    }

    async #waitConnected(node: TrackedNode, timeoutMs: number): Promise<boolean> {
        const deadline = Date.now() + timeoutMs;
        while (Date.now() < deadline) {
            if (node.peer.lifecycle.connectionState === NodeConnectionState.Connected && node.peer.lifecycle.isSeeded) {
                return true;
            }
            await new Promise(resolve => setTimeout(resolve, 50));
        }
        return false;
    }

    /** The node a source key belongs to, for callers that address a node through one of its units. */
    nodeIdOf(sourceKey: string): string | undefined {
        return this.#nodeOf(sourceKey)?.nodeId;
    }

    nodes(): MatterNodeSummary[] {
        return [...this.#nodes.values()].map(node => summarize(node));
    }

    status(): Record<string, unknown> {
        return {
            running: this.#controller !== undefined,
            port: this.#options.port,
            fabricLabel: this.#options.fabricLabel,
            bleEnabled: this.#options.ble ?? false,
            nodes: this.nodes(),
        };
    }

    #requireController(): ServerNode {
        if (this.#controller === undefined) {
            throw new BridgeError("source-unavailable", "The Matter controller is not running");
        }
        return this.#controller as ServerNode;
    }

    #nodeOf(sourceKey: string): TrackedNode | undefined {
        for (const node of this.#nodes.values()) {
            if (node.units.has(sourceKey)) {
                return node;
            }
        }
        return undefined;
    }

    #unit(sourceKey: string): TrackedUnit {
        const unit = this.#nodeOf(sourceKey)?.units.get(sourceKey);
        if (unit === undefined) {
            throw new BridgeError("device-not-found", `The Matter controller has no device "${sourceKey}"`);
        }
        return unit;
    }

    /** Starts following a commissioned peer: its connection state and every switchable endpoint. */
    #track(peer: ClientNode, preferredName?: string): TrackedNode {
        const address = peer.peerAddress;
        if (address === undefined) {
            throw new BridgeError("pairing-failed", `Peer ${peer.id} has no operational address`);
        }
        const nodeId = address.nodeId.toString();
        const existing = this.#nodes.get(nodeId);
        if (existing !== undefined) {
            return existing;
        }

        const node: TrackedNode = {
            peer,
            nodeId,
            units: new Map(),
            observers: [],
            reachable: peer.lifecycle.connectionState === NodeConnectionState.Connected,
            preferredName,
        };
        this.#nodes.set(nodeId, node);
        this.#applySubscriptionSettings(node);

        const onConnection = (state: NodeConnectionState) => {
            const reachable = state === NodeConnectionState.Connected;
            this.#log.debug(`Node ${nodeId} connection: ${NodeConnectionState[state]}`);
            if (reachable === node.reachable) {
                return;
            }
            node.reachable = reachable;
            if (!reachable) {
                for (const unit of node.units.values()) {
                    this.#sink?.deviceState(unit.sourceKey, { reachable: false });
                }
                return;
            }
            // On reconnect the new subscription refreshed the cache, so the units are announced again with their
            // current description and state. This also covers endpoints that appeared while the node was away.
            this.#scan(node, { reannounce: true });
        };
        peer.lifecycle.connectionStateChanged.on(onConnection);
        node.observers.push(() => peer.lifecycle.connectionStateChanged.off(onConnection));

        // Every report or keepalive of the subscription is a sign of life. It restores "reachable" for a unit the
        // core marked unreachable after a command that went unanswered while the session itself survived.
        const onAlive = () => {
            if (!node.reachable) {
                return;
            }
            for (const unit of node.units.values()) {
                this.#sink?.deviceState(unit.sourceKey, { reachable: true });
            }
        };
        const networkEvents = peer.eventsOf(NetworkClient);
        networkEvents.subscriptionAlive.on(onAlive);
        node.observers.push(() => networkEvents.subscriptionAlive.off(onAlive));

        if (peer.lifecycle.isSeeded) {
            this.#scan(node);
        } else {
            const onSeeded = () => this.#scan(node);
            peer.lifecycle.seeded.once(onSeeded);
            node.observers.push(() => peer.lifecycle.seeded.off(onSeeded));
        }
        return node;
    }

    /**
     * Applies the configured report interval to a peer's subscription. matter.js re-subscribes on its own when the
     * setting changes, so this also takes effect for peers paired under an earlier configuration.
     */
    #applySubscriptionSettings(node: TrackedNode): void {
        const maxInterval = this.#options.subscribeMaxIntervalSeconds;
        if (maxInterval === undefined) {
            return;
        }
        node.peer
            .setStateOf(NetworkClient, { defaultSubscription: { maxIntervalCeiling: Seconds(maxInterval) } })
            .catch(error => this.#log.warn(`Node ${node.nodeId}: report interval not applied: ${describeError(error)}`));
    }

    /**
     * Reports the endpoints of a node that can be switched. New ones are tracked and announced; with `reannounce`
     * the ones already tracked are announced again.
     */
    #scan(node: TrackedNode, options?: { reannounce?: boolean }): void {
        const switchable = [...node.peer.endpoints].filter(endpoint => isSwitchable(endpoint));
        for (const [index, endpoint] of switchable.entries()) {
            const sourceKey = `${node.nodeId}/${endpoint.number}`;
            const known = node.units.has(sourceKey);
            if (known && !options?.reannounce) {
                continue;
            }
            if (!known) {
                const unit: TrackedUnit = { sourceKey, endpoint, observers: [] };
                node.units.set(sourceKey, unit);
                const onOffChanged = (on: boolean) => this.#sink?.deviceState(sourceKey, { on });
                const events = endpoint.eventsOf(OnOffClient);
                events.onOff$Changed.on(onOffChanged);
                unit.observers.push(() => events.onOff$Changed.off(onOffChanged));
            }
            this.#sink?.deviceAvailable(describeUnit(node, endpoint, sourceKey, switchable.length, index), {
                on: endpoint.maybeStateOf(OnOffClient)?.onOff,
                reachable: node.reachable,
            });
        }
    }

    #release(node: TrackedNode): void {
        for (const stop of node.observers) {
            stop();
        }
        node.observers.length = 0;
        for (const unit of node.units.values()) {
            for (const stop of unit.observers) {
                stop();
            }
            unit.observers.length = 0;
        }
    }
}

function isSwitchable(endpoint: Endpoint): boolean {
    if (endpoint.maybeNumber === undefined || endpoint.number === 0 || !endpoint.behaviors.has(OnOffClient)) {
        return false;
    }
    // Only endpoints that implement On/Off as a server hold the attribute; a pure client (a wall switch that
    // controls other devices) has no state to read.
    if (endpoint.maybeStateOf(OnOffClient)?.onOff === undefined) {
        return false;
    }
    const types = deviceTypesOf(endpoint);
    return !types.some(type => NON_LOAD_DEVICE_TYPES.has(type));
}

function deviceTypesOf(endpoint: Endpoint): number[] {
    return (endpoint.maybeStateOf(DescriptorClient)?.deviceTypeList ?? []).map(entry => Number(entry.deviceType));
}

function describeUnit(
    node: TrackedNode,
    endpoint: Endpoint,
    sourceKey: string,
    unitCount: number,
    index: number,
): SourceDevice {
    const basic = node.peer.maybeStateOf(BasicInformationClient);
    const bridged = endpoint.maybeStateOf(BridgedDeviceBasicInformationClient);
    const kind: DeviceKind = deviceTypesOf(endpoint).some(type => LIGHT_DEVICE_TYPES.has(type)) ? "light" : "plug";

    const info: DeviceInfo = {
        vendorName: nonEmpty(bridged?.vendorName) ?? nonEmpty(basic?.vendorName),
        productName: nonEmpty(bridged?.productName) ?? nonEmpty(basic?.productName),
        serialNumber: nonEmpty(bridged?.serialNumber) ?? nonEmpty(basic?.serialNumber),
        softwareVersion: nonEmpty(bridged?.softwareVersionString) ?? nonEmpty(basic?.softwareVersionString),
        vendorId: basic?.vendorId === undefined ? undefined : Number(basic.vendorId),
        productId: basic?.productId,
    };

    const suffix = unitCount > 1 ? ` ${index + 1}` : "";
    const label =
        node.preferredName !== undefined
            ? `${node.preferredName}${suffix}`
            : (nonEmpty(bridged?.nodeLabel) ??
              (nonEmpty(basic?.nodeLabel) !== undefined ? `${basic?.nodeLabel}${suffix}` : undefined) ??
              `${nonEmpty(info.productName) ?? (kind === "light" ? "Luce" : "Presa")}${suffix}`);

    return {
        sourceKey,
        hardwareKey: hardwareKeyOf(node, endpoint, bridged?.uniqueId),
        suggestedName: label,
        kind,
        info,
    };
}

/**
 * An identity for the physical unit that outlives a factory reset: the serial number where the device reports a
 * plausible one, together with the MAC address of its Wi-Fi or Ethernet interface, otherwise a MAC address alone.
 * The Matter UniqueID is deliberately not used because the specification has it change on factory reset.
 */
function unitIdentityOf(peer: ClientNode): string | undefined {
    const basic = peer.maybeStateOf(BasicInformationClient);
    const product = `${basic?.vendorId === undefined ? "?" : Number(basic.vendorId)}:${basic?.productId ?? "?"}`;
    const interfaces = [...(peer.maybeStateOf(GeneralDiagnosticsClient)?.networkInterfaces ?? [])];
    const macOf = (candidates: typeof interfaces): string | undefined => {
        for (const networkInterface of candidates) {
            const mac = Buffer.from(networkInterface.hardwareAddress as Uint8Array).toString("hex");
            if (mac.length >= 12 && !/^0+$/.test(mac)) {
                return mac;
            }
        }
        return undefined;
    };
    // The MAC address of a Wi-Fi or Ethernet interface is fixed in the factory. A Thread interface reports an
    // address the device may choose anew when it joins a network, so it identifies a unit only as a last resort.
    const fixedMac = macOf(interfaces.filter(i => Number(i.type) === 1 || Number(i.type) === 2));
    const serial = nonEmpty(basic?.serialNumber);
    if (serial !== undefined && isPlausibleSerial(serial)) {
        // Some products ship every unit with the same serial number; the MAC keeps such units apart.
        return `serial:${product}:${serial}:${fixedMac ?? "-"}`;
    }
    const mac = fixedMac ?? macOf(interfaces);
    return mac === undefined ? undefined : `mac:${mac}`;
}

function hardwareKeyOf(node: TrackedNode, endpoint: Endpoint, bridgedUniqueId: string | undefined): string | undefined {
    if (nonEmpty(bridgedUniqueId) !== undefined) {
        // Behind another bridge the bridged UniqueID is the only per-device identity there is.
        const basic = node.peer.maybeStateOf(BasicInformationClient);
        const product = `${basic?.vendorId === undefined ? "?" : Number(basic.vendorId)}:${basic?.productId ?? "?"}`;
        return `bridged:${product}:${nonEmpty(basic?.serialNumber) ?? "?"}:${bridgedUniqueId}`;
    }
    const identity = unitIdentityOf(node.peer);
    return identity === undefined ? undefined : `${identity}:${endpoint.number}`;
}

/** False for serial numbers that are placeholders rather than the number of one unit. */
export function isPlausibleSerial(serial: string): boolean {
    return (
        serial.length >= 6 &&
        !/^(.)\1+$/.test(serial) &&
        !/^(test|default|unknown|none|null|serial|sn\b|n\/a)/i.test(serial) &&
        !["123456", "1234567", "12345678", "123456789", "1234567890", "0123456789"].includes(serial)
    );
}

function summarize(node: TrackedNode): MatterNodeSummary {
    const { peer } = node;
    const basic = peer.maybeStateOf(BasicInformationClient);
    const interfaces = peer.maybeStateOf(GeneralDiagnosticsClient)?.networkInterfaces ?? [];
    const addresses = (peer.state.commissioning.addresses ?? []).flatMap(address =>
        "ip" in address ? [`${address.ip}:${address.port}`] : [],
    );
    return {
        nodeId: node.nodeId,
        connection: CONNECTION_NAMES[peer.lifecycle.connectionState],
        vendorName: nonEmpty(basic?.vendorName),
        productName: nonEmpty(basic?.productName),
        serialNumber: nonEmpty(basic?.serialNumber),
        softwareVersion: nonEmpty(basic?.softwareVersionString),
        specificationVersion: formatSpecificationVersion(basic?.specificationVersion),
        networkTypes: [...new Set(interfaces.filter(i => i.isOperational).map(i => INTERFACE_TYPE_NAMES[Number(i.type)] ?? "other"))],
        addresses,
        sourceKeys: [...node.units.keys()],
    };
}

const CONNECTION_NAMES: Record<NodeConnectionState, MatterNodeSummary["connection"]> = {
    [NodeConnectionState.Connected]: "connected",
    [NodeConnectionState.Disconnected]: "disconnected",
    [NodeConnectionState.Reconnecting]: "reconnecting",
    [NodeConnectionState.WaitingForDeviceDiscovery]: "waiting-for-discovery",
};

const INTERFACE_TYPE_NAMES: Record<number, string> = { 1: "wifi", 2: "ethernet", 3: "cellular", 4: "thread" };

/** Formats the BasicInformation SpecificationVersion (major.minor.patch.reserved, one byte each) as "1.4.0". */
export function formatSpecificationVersion(version: number | undefined): string | undefined {
    if (version === undefined || version === 0) {
        return undefined;
    }
    return `${(version >>> 24) & 0xff}.${(version >>> 16) & 0xff}.${(version >>> 8) & 0xff}`;
}

function pairingIdentification(request: PairingRequest): { pairingCode: string } | { passcode: number; discriminator?: number } {
    if (request.pairingCode !== undefined) {
        const code = request.pairingCode.trim();
        const normalized = code.toUpperCase().startsWith("MT:") ? code : code.replace(/[\s-]/g, "");
        if (!normalized.toUpperCase().startsWith("MT:") && !/^\d{11}$|^\d{21}$/.test(normalized)) {
            throw new BridgeError("bad-request", "A manual pairing code has 11 or 21 digits; a QR payload starts with MT:");
        }
        return { pairingCode: normalized };
    }
    if (request.passcode !== undefined) {
        return request.discriminator === undefined
            ? { passcode: request.passcode }
            : { passcode: request.passcode, discriminator: request.discriminator };
    }
    throw new BridgeError("bad-request", "Pairing needs a pairing code or a passcode");
}

/** The setup passcode a pairing request carries, or `undefined` when its code cannot be decoded. */
function passcodeOf(identification: { pairingCode: string } | { passcode: number }): number | undefined {
    if ("passcode" in identification) {
        return identification.passcode;
    }
    try {
        const code = identification.pairingCode;
        if (code.toUpperCase().startsWith("MT:")) {
            return QrPairingCodeCodec.decode(code)[0]?.passcode;
        }
        return ManualPairingCodeCodec.decode(code).passcode;
    } catch {
        return undefined;
    }
}

function nonEmpty(value: string | undefined): string | undefined {
    return value !== undefined && value.trim().length > 0 ? value.trim() : undefined;
}
