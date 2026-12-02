import { Endpoint, type Environment, ServerNode, VendorId } from "@matter/main";
import { OnOffPlugInUnitDevice } from "@matter/main/devices/on-off-plug-in-unit";

export interface SimulatedPlugOptions {
    /** Environment of the host the plug runs on. */
    environment: Environment;
    /** Storage id of the plug; also used to derive its serial number. */
    id: string;
    /** Product name the plug reports. */
    productName?: string;
    vendorName?: string;
    serialNumber?: string;
    /** Number of independently switched sockets; each becomes one endpoint. */
    sockets?: number;
    /** Setup passcode and discriminator. Random ones are generated when omitted. */
    passcode?: number;
    discriminator?: number;
    port?: number;
}

/**
 * A Matter-over-IP smart plug implemented with the real Matter stack.
 *
 * It behaves like a commercial On/Off Plug-in Unit: it advertises itself for commissioning, accepts several
 * controllers (multi-admin), reports state changes to subscribers and can be switched locally, as with the button
 * on a real plug. The tests use it in place of hardware; `meb simulate-plug` runs one on the real network so that
 * the path from Alexa through the bridge can be tried before any real plug is involved.
 */
export class SimulatedPlug {
    readonly #options: SimulatedPlugOptions;
    #node: ServerNode | undefined;
    #sockets: Endpoint<OnOffPlugInUnitDevice>[] = [];
    readonly #listeners = new Set<(socket: number, on: boolean) => void>();

    private constructor(options: SimulatedPlugOptions) {
        this.#options = options;
    }

    /** Creates the plug and plugs it in. */
    static async create(options: SimulatedPlugOptions): Promise<SimulatedPlug> {
        const plug = new SimulatedPlug(options);
        await plug.powerOn();
        return plug;
    }

    get id(): string {
        return this.#options.id;
    }

    /** True while the plug has power and is on the network. */
    get powered(): boolean {
        return this.#node !== undefined;
    }

    /** The 11-digit code a controller needs while the plug is in factory pairing mode. */
    get manualPairingCode(): string {
        return this.#requireNode().state.commissioning.pairingCodes.manualPairingCode;
    }

    get qrPairingCode(): string {
        return this.#requireNode().state.commissioning.pairingCodes.qrPairingCode;
    }

    /** Number of controllers (fabrics) the plug is paired with. */
    get fabricCount(): number {
        return Object.keys(this.#requireNode().state.commissioning.fabrics).length;
    }

    /** State of a socket. Sockets are numbered from 0. */
    isOn(socket = 0): boolean {
        return this.#socket(socket).state.onOff.onOff;
    }

    /** Switches a socket at the device itself, as pressing its button does. Subscribers are notified. */
    async setLocally(on: boolean, socket = 0): Promise<void> {
        await this.#socket(socket).set({ onOff: { onOff: on } });
    }

    async pressButton(socket = 0): Promise<void> {
        await this.setLocally(!this.isOn(socket), socket);
    }

    /** Registers a listener for every state change, whoever caused it. Returns a function that removes it. */
    onChange(listener: (socket: number, on: boolean) => void): () => void {
        this.#listeners.add(listener);
        return () => this.#listeners.delete(listener);
    }

    /** Gives the plug power. It keeps its pairings and its last state. */
    async powerOn(): Promise<void> {
        if (this.#node !== undefined) {
            return;
        }
        const { environment, id, passcode, discriminator, port } = this.#options;
        const serialNumber = this.#options.serialNumber ?? `SIM-${id}`;
        const productName = this.#options.productName ?? "Simulated Plug";
        const socketCount = Math.max(1, this.#options.sockets ?? 1);

        const node = await ServerNode.create({
            id,
            environment,
            network: { port: port ?? 5540 },
            commissioning: passcode !== undefined && discriminator !== undefined ? { passcode, discriminator } : {},
            productDescription: { name: productName.slice(0, 32), deviceType: OnOffPlugInUnitDevice.deviceType },
            basicInformation: {
                vendorName: this.#options.vendorName ?? "MEB Simulation",
                vendorId: VendorId(0xfff1),
                productName: productName.slice(0, 32),
                productLabel: productName.slice(0, 64),
                productId: 0x8001,
                serialNumber: serialNumber.slice(0, 32),
                uniqueId: `uid-${serialNumber}`.slice(0, 32),
                hardwareVersion: 1,
                hardwareVersionString: "1",
                softwareVersion: 1,
                softwareVersionString: "1.0.0",
            },
        });

        const sockets: Endpoint<OnOffPlugInUnitDevice>[] = [];
        for (let index = 0; index < socketCount; index++) {
            const endpoint = new Endpoint(OnOffPlugInUnitDevice, { id: `socket${index + 1}` });
            await node.add(endpoint);
            endpoint.events.onOff.onOff$Changed.on(on => {
                for (const listener of this.#listeners) {
                    listener(index, on);
                }
            });
            sockets.push(endpoint);
        }
        await node.start();
        this.#node = node;
        this.#sockets = sockets;
    }

    /** Cuts the power. The plug vanishes from the network without saying goodbye to its controllers. */
    async powerOff(): Promise<void> {
        const node = this.#node;
        this.#node = undefined;
        this.#sockets = [];
        await node?.close();
    }

    /** Factory reset: every pairing is forgotten and the plug is in pairing mode again, with the same serial. */
    async factoryReset(): Promise<void> {
        await this.#requireNode().erase();
    }

    #requireNode(): ServerNode {
        if (this.#node === undefined) {
            throw new Error(`Simulated plug ${this.#options.id} has no power`);
        }
        return this.#node;
    }

    #socket(index: number): Endpoint<OnOffPlugInUnitDevice> {
        this.#requireNode();
        const socket = this.#sockets[index];
        if (socket === undefined) {
            throw new Error(`Simulated plug ${this.#options.id} has no socket ${index}`);
        }
        return socket;
    }
}
