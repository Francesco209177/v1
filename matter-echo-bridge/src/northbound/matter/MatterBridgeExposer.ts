import { Endpoint, type Environment, ServerNode, VendorId } from "@matter/main";
import { BridgedDeviceBasicInformationServer } from "@matter/main/behaviors/bridged-device-basic-information";
import { OnOffServer } from "@matter/main/behaviors/on-off";
import { OnOffLightDevice } from "@matter/main/devices/on-off-light";
import { OnOffPlugInUnitDevice } from "@matter/main/devices/on-off-plug-in-unit";
import { AggregatorEndpoint } from "@matter/main/endpoints/aggregator";
import { CommissioningServer } from "@matter/main/node";
import { DeviceCommissioner } from "@matter/main/protocol";
import { Status, StatusResponseError } from "@matter/main/types";
import type { BridgeCore } from "../../core/BridgeCore.js";
import type { EventLog } from "../../core/EventLog.js";
import { BridgeError, describeError } from "../../core/errors.js";
import type { Log } from "../../core/log.js";
import type { BridgeDevice, DeviceChange, DeviceRecord } from "../../core/types.js";
import type { Exposer } from "../Exposer.js";

export interface MatterBridgeOptions {
    environment: Environment;
    core: BridgeCore;
    log: Log;
    eventLog: EventLog;
    /** UDP port of the bridge node. Alexa only finds Matter devices on 5540. */
    port: number;
    /** Announce and accept connections over IPv4 as well as IPv6. */
    ipv4?: boolean;
    /** Name of the bridge as announced on the network and stored as its node label. */
    name: string;
    vendorName: string;
    productName: string;
    /** CSA vendor id. 0xFFF1 to 0xFFF4 are the test vendors an uncertified device has to use. */
    vendorId: number;
    productId: number;
    /** Serial number of this bridge installation, stable across restarts. */
    serialNumber: string;
    /**
     * Fixed setup passcode and discriminator. Leave both unset to have random ones generated on first start and
     * kept in the bridge's storage.
     */
    passcode?: number;
    discriminator?: number;
}

export interface MatterBridgeFabric {
    fabricIndex: number;
    label: string;
    rootVendorId: number;
    /** Ecosystem name for well-known vendor ids, e.g. "Amazon Alexa". */
    ecosystem?: string;
}

export interface MatterBridgePairingInfo {
    manualPairingCode: string;
    qrPairingCode: string;
    /** Whether the bridge currently accepts a new pairing with these codes. */
    windowOpen: boolean;
}

/** Vendor ids of the common controller ecosystems, used only to label fabrics in status output. */
const ECOSYSTEM_BY_VENDOR_ID: Record<number, string> = {
    0x1217: "Amazon Alexa",
    0x6006: "Google Home",
    0x1349: "Apple Home",
    0x1384: "Apple Keychain",
    0x110a: "Samsung SmartThings",
    0x134b: "Home Assistant",
};

/** Keeps the setup codes out of the log; the admin interface shows them on request instead. */
class QuietCommissioningServer extends CommissioningServer {
    protected override initiateCommissioning(): void {
        // Intentionally empty: the default implementation writes the passcode and the QR code to the log.
    }
}

const BridgeRoot = ServerNode.RootEndpoint.with(QuietCommissioningServer);

/** A change set that makes {@link MatterBridgeExposer} re-apply every aspect of a device. */
const EVERYTHING: DeviceChange = { exposure: true, reachable: true, on: true, name: true, info: true };

/** On/Off with the Lighting feature, which both the plug-in unit and the light device types require. */
const LightingOnOffServer = OnOffServer.with("Lighting");

/**
 * Presents the bridge's devices to Alexa as a Matter bridge.
 *
 * The node consists of the root endpoint, an Aggregator on endpoint 1 and one bridged endpoint per device with the
 * Bridged Device Basic Information and On/Off clusters. Alexa commissions the node once over the IP network and
 * afterwards learns state changes through its subscription; a command it sends is forwarded to the real device and
 * only acknowledged after that device confirmed.
 *
 * Each bridged endpoint is created with the device's registry id, so matter.js gives it the same endpoint number
 * after every restart and Alexa keeps recognising it.
 */
export class MatterBridgeExposer implements Exposer {
    readonly channel = "matter" as const;
    readonly #options: MatterBridgeOptions;
    readonly #core: BridgeCore;
    readonly #log: Log;
    readonly #endpoints = new Map<string, Endpoint>();
    readonly #subscriptions: Array<() => void> = [];
    #server: ServerNode | undefined;
    #aggregator: Endpoint | undefined;
    /** Structure and attribute changes are applied one at a time, in the order the core announced them. */
    #queue: Promise<void> = Promise.resolve();

    constructor(options: MatterBridgeOptions) {
        this.#options = options;
        this.#core = options.core;
        this.#log = options.log;
    }

    async start(): Promise<void> {
        if (this.#server !== undefined) {
            throw new BridgeError("conflict", "The Matter bridge is already running");
        }
        const { environment, port, ipv4, name, vendorName, productName, vendorId, productId, serialNumber } = this.#options;
        const { passcode, discriminator } = this.#options;

        const server = await ServerNode.create(BridgeRoot, {
            id: "bridge",
            environment,
            network: { port, ipv4: ipv4 ?? true },
            commissioning: passcode !== undefined && discriminator !== undefined ? { passcode, discriminator } : {},
            productDescription: { name: name.slice(0, 32), deviceType: AggregatorEndpoint.deviceType },
            basicInformation: {
                vendorName: vendorName.slice(0, 32),
                vendorId: VendorId(vendorId),
                productName: productName.slice(0, 32),
                productLabel: productName.slice(0, 64),
                productId,
                nodeLabel: name.slice(0, 32),
                serialNumber: serialNumber.slice(0, 32),
                uniqueId: serialNumber.slice(0, 32),
                hardwareVersion: 1,
                hardwareVersionString: "1",
                softwareVersion: 1,
                softwareVersionString: "0.1.0",
            },
        });
        this.#server = server;

        // The Aggregator is created first so that it gets endpoint 1, which Alexa expects to exist.
        const aggregator = new Endpoint(AggregatorEndpoint, { id: "aggregator" });
        await server.add(aggregator);
        this.#aggregator = aggregator;

        // Subscribe before building the endpoints. A device that connects or switches while they are being built
        // is then brought up to date by its event, which runs after the endpoint exists; the core announces a
        // state only once, so a missed change would leave the endpoint wrong for good.
        this.#subscriptions.push(
            this.#core.events.on("deviceAdded", device => this.#enqueue(() => this.#sync(device, EVERYTHING))),
            this.#core.events.on("deviceRemoved", device => this.#enqueue(() => this.#removeEndpoint(device.record.id))),
            this.#core.events.on("deviceUpdated", (device, change) => this.#enqueue(() => this.#sync(device, change))),
        );
        for (const device of this.#core.devices()) {
            this.#enqueue(() => this.#sync(device, EVERYTHING));
        }
        await this.#queue;

        const fabricsChanged = (fabricIndex: number, action: string) => {
            const fabric = this.fabrics().find(candidate => candidate.fabricIndex === fabricIndex);
            const who = fabric === undefined ? `fabric ${fabricIndex}` : `${fabric.ecosystem ?? "controller"} "${fabric.label}"`;
            this.#options.eventLog.record({
                level: "info",
                type: `bridge-fabric-${action}`,
                message: `Matter bridge: ${who} ${action}`,
                data: { fabricIndex, rootVendorId: fabric?.rootVendorId },
            });
        };
        server.events.commissioning.fabricsChanged.on(fabricsChanged);
        this.#subscriptions.push(() => server.events.commissioning.fabricsChanged.off(fabricsChanged));

        await server.start();
        const commissioned = server.lifecycle.isCommissioned;
        this.#log.info(
            `Matter bridge online on UDP port ${port} with ${this.#endpoints.size} device(s); ` +
                (commissioned
                    ? `paired with ${this.fabrics().length} controller(s)`
                    : "not paired yet, run the pairing command to get the setup code"),
        );
        if (port !== 5540) {
            this.#log.warn(`The Matter bridge listens on port ${port}; Alexa only discovers Matter devices on port 5540`);
        }
    }

    async stop(): Promise<void> {
        for (const unsubscribe of this.#subscriptions.splice(0)) {
            unsubscribe();
        }
        await this.#queue.catch(() => undefined);
        const server = this.#server;
        this.#server = undefined;
        this.#aggregator = undefined;
        this.#endpoints.clear();
        if (server !== undefined) {
            await server.close();
        }
    }

    /** Controllers the bridge is paired with. */
    fabrics(): MatterBridgeFabric[] {
        const server = this.#server;
        if (server === undefined) {
            return [];
        }
        return Object.values(server.state.commissioning.fabrics).map(fabric => {
            const rootVendorId = Number(fabric.rootVendorId);
            return {
                fabricIndex: Number(fabric.fabricIndex),
                label: fabric.label,
                rootVendorId,
                ecosystem: ECOSYSTEM_BY_VENDOR_ID[rootVendorId],
            };
        });
    }

    /** What identifies the bridge node in pairing mode, or `undefined` while it is not running. */
    setupData(): { passcode: number; discriminator: number; vendorId: number; productId: number } | undefined {
        const commissioning = this.#server?.state.commissioning;
        return commissioning === undefined
            ? undefined
            : {
                  passcode: commissioning.passcode,
                  discriminator: commissioning.discriminator,
                  vendorId: this.#options.vendorId,
                  productId: this.#options.productId,
              };
    }

    /** The setup codes to enter in the Alexa app. Treat them like a password while a pairing window is open. */
    pairingInfo(): MatterBridgePairingInfo {
        const server = this.#requireServer();
        const { pairingCodes } = server.state.commissioning;
        return {
            manualPairingCode: pairingCodes.manualPairingCode,
            qrPairingCode: pairingCodes.qrPairingCode,
            windowOpen: this.#windowIsOpen(server),
        };
    }

    /**
     * Whether the node accepts a pairing right now. The node closes its window on its own: 15 minutes after it was
     * opened on a paired bridge, and after two days or twenty failed attempts on a bridge that was never paired.
     * The Administrator Commissioning cluster cannot answer this: its attribute only covers windows a controller
     * opened, not the initial one.
     */
    #windowIsOpen(server: ServerNode): boolean {
        return Number(server.env.get(DeviceCommissioner).windowStatus) !== 0;
    }

    /**
     * Makes the bridge accept a pairing with its setup codes: for 15 minutes when it is already paired with a
     * controller, for up to two days when it is not. Also reopens a window that has timed out.
     */
    async openPairingWindow(): Promise<MatterBridgePairingInfo> {
        const server = this.#requireServer();
        if (!this.#windowIsOpen(server)) {
            await server.act(agent => agent.get(QuietCommissioningServer).enterCommissionableMode());
            this.#options.eventLog.record({
                level: "info",
                type: "bridge-pairing-window",
                message: `Matter bridge pairing window opened${server.lifecycle.isCommissioned ? " for 15 minutes" : ""}`,
            });
        }
        return this.pairingInfo();
    }

    /**
     * Removes every pairing of the bridge node and gives it new setup codes. Alexa then has to add the bridge again;
     * the plugs stay paired with the bridge's controller.
     */
    async factoryReset(): Promise<void> {
        const server = this.#requireServer();
        this.#options.eventLog.record({
            level: "warn",
            type: "bridge-factory-reset",
            message: "Matter bridge node reset: all controller pairings removed",
        });
        void server;
        await this.stop();
        // The stopped node is replaced by a bare one with the same identity, whose only job is to erase the storage
        // that holds the fabrics, the setup codes and the endpoint numbering.
        const blank = await ServerNode.create(BridgeRoot, {
            id: "bridge",
            environment: this.#options.environment,
            network: { port: this.#options.port, ipv4: this.#options.ipv4 ?? true },
        });
        try {
            await blank.erase();
        } finally {
            await blank.close();
        }
        await this.start();
    }

    status(): Record<string, unknown> {
        const server = this.#server;
        return {
            running: server !== undefined,
            port: this.#options.port,
            commissioned: server?.lifecycle.isCommissioned ?? false,
            fabrics: this.fabrics(),
            endpoints: [...this.#endpoints.entries()].map(([deviceId, endpoint]) => ({
                deviceId,
                endpoint: endpoint.maybeNumber,
            })),
        };
    }

    #requireServer(): ServerNode {
        if (this.#server === undefined) {
            throw new BridgeError("source-unavailable", "The Matter bridge is not running");
        }
        return this.#server;
    }

    #enqueue(action: () => Promise<void>): void {
        this.#queue = this.#queue.then(action).catch(error => {
            this.#log.error(`Updating the Matter bridge failed: ${describeError(error)}`);
        });
    }

    /** Brings the bridged endpoint of a device in line with the device after `change`. */
    async #sync(device: BridgeDevice, change: DeviceChange): Promise<void> {
        if (this.#server === undefined) {
            return;
        }
        // Record and state are live objects of the core, so this applies the device as it is now, which may be
        // newer than the event that queued this call.
        const { record, state } = device;
        const exposed = record.exposure.includes("matter") && this.#core.device(record.id) !== undefined;
        const endpoint = this.#endpoints.get(record.id);

        if (!exposed) {
            if (endpoint !== undefined) {
                await this.#removeEndpoint(record.id);
            }
            return;
        }
        if (endpoint === undefined) {
            await this.#addEndpoint(device);
            return;
        }

        if (change.reachable) {
            await endpoint.setStateOf(BridgedDeviceBasicInformationServer, { reachable: state.reachable });
        }
        if (change.on && state.on !== undefined) {
            await endpoint.setStateOf(LightingOnOffServer, { onOff: state.on });
        }
        if (change.name || change.info) {
            await endpoint.setStateOf(BridgedDeviceBasicInformationServer, basicInformationOf(record));
        }
    }

    async #addEndpoint(device: BridgeDevice): Promise<void> {
        const aggregator = this.#aggregator;
        if (aggregator === undefined || this.#endpoints.has(device.record.id)) {
            return;
        }
        const { record, state } = device;
        const core = this.#core;
        const deviceId = record.id;

        const forward = async (on: boolean): Promise<void> => {
            try {
                await core.setOnOff(deviceId, on, "matter");
            } catch (error) {
                // The controller gets a failure status instead of a success for a command that did not reach the
                // device, so Alexa can tell the user that the device is not responding.
                throw StatusResponseError.create(Status.Failure, describeError(error));
            }
        };

        // matter.js routes Toggle, OffWithEffect and the timed commands through on() and off().
        class ForwardingOnOffServer extends LightingOnOffServer {
            override async on(): Promise<void> {
                await forward(true);
                await super.on();
            }

            override async off(): Promise<void> {
                await forward(false);
                await super.off();
            }
        }

        const config = {
            id: deviceId,
            bridgedDeviceBasicInformation: { ...basicInformationOf(record), reachable: state.reachable },
            // Without a known state the value persisted from the last run stays in place.
            ...(state.on !== undefined ? { onOff: { onOff: state.on } } : {}),
        };
        const endpoint: Endpoint =
            record.kind === "light"
                ? new Endpoint(OnOffLightDevice.with(BridgedDeviceBasicInformationServer, ForwardingOnOffServer), config)
                : new Endpoint(OnOffPlugInUnitDevice.with(BridgedDeviceBasicInformationServer, ForwardingOnOffServer), config);
        await aggregator.add(endpoint);
        this.#endpoints.set(deviceId, endpoint);
        this.#log.debug(`Bridged endpoint ${endpoint.maybeNumber ?? "?"} added for "${record.name}"`);
    }

    async #removeEndpoint(deviceId: string): Promise<void> {
        const endpoint = this.#endpoints.get(deviceId);
        if (endpoint === undefined) {
            return;
        }
        this.#endpoints.delete(deviceId);
        await endpoint.delete();
        this.#log.debug(`Bridged endpoint for device ${deviceId} removed`);
    }
}

function basicInformationOf(record: DeviceRecord): {
    nodeLabel: string;
    vendorName?: string;
    productName?: string;
    serialNumber?: string;
    uniqueId: string;
} {
    return {
        nodeLabel: record.name.slice(0, 32),
        ...(record.info.vendorName !== undefined ? { vendorName: record.info.vendorName.slice(0, 32) } : {}),
        ...(record.info.productName !== undefined ? { productName: record.info.productName.slice(0, 32) } : {}),
        ...(record.info.serialNumber !== undefined ? { serialNumber: record.info.serialNumber.slice(0, 32) } : {}),
        // Derived from the registry id, which stays the same when the physical unit is paired again.
        uniqueId: `meb-${record.id}`,
    };
}
