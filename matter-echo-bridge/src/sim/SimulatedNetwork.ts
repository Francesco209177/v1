import {
    Crypto,
    Entropy,
    Environment,
    MemoryStorageDriver,
    type MockNetwork,
    MockStorageService,
    Network,
    NetworkSimulator,
    type SupportedStorageTypes,
} from "@matter/main";

interface SimHost {
    index: number;
    network: MockNetwork;
    isolated: boolean;
    addresses: Set<string>;
}

/**
 * An in-process IP network for running real Matter nodes without sockets.
 *
 * Every simulated host gets its own matter.js environment with its own address, its own mDNS responder and its own
 * storage, exactly as separate machines would. The full protocol stack runs on top: discovery, commissioning,
 * encrypted sessions and subscriptions. This is what the end-to-end tests and the `selftest` command use, and it
 * works on machines that have no IPv6 or no multicast.
 *
 * A host can be cut off from the network and reconnected to simulate an outage, and re-created under the same name to
 * simulate a restart with the same address and the same persisted data.
 */
export class SimulatedNetwork {
    readonly simulator = new NetworkSimulator();
    readonly #hosts = new Map<string, SimHost>();
    readonly #stores = new Map<string, Record<string, Record<string, SupportedStorageTypes>>>();
    readonly #isolatedAddresses = new Set<string>();
    #nextIndex = 1;

    constructor() {
        // A cut-off host can neither be heard: its outgoing packets are dropped before they are routed.
        this.simulator.router.intercept((packet, route) => {
            if (!this.#isolatedAddresses.has(packet.sourceAddress)) {
                route(packet);
            }
        });
    }

    /**
     * Creates the environment of the host `name`. Calling it again for the same name models a restart of that host:
     * the new environment has the same addresses and sees the data the previous one stored.
     */
    createEnvironment(name: string): Environment {
        const previous = this.#hosts.get(name);
        const index = previous?.index ?? this.#nextIndex++;
        if (index > 250) {
            throw new Error("The simulated network supports at most 250 hosts");
        }
        if (previous !== undefined) {
            this.simulator.removeHost(previous.network);
            this.simulator.router.delete(previous.network.router);
        }

        const network = this.simulator.addHost(index);
        const details = network.getIpMac("fake0");
        const host: SimHost = {
            index,
            network,
            isolated: previous?.isolated ?? false,
            addresses: new Set([...details.ipV4, ...details.ipV6]),
        };
        // Incoming packets, unicast and multicast alike, stop at a cut-off host.
        network.router.intercept((packet, route) => {
            if (!host.isolated) {
                route(packet);
            }
        });
        this.#hosts.set(name, host);

        const environment = new Environment(name);
        const platform = Environment.default;
        environment.set(Crypto, platform.get(Crypto));
        environment.set(Entropy, platform.get(Entropy));
        environment.set(Network, network);
        new MockStorageService(environment, namespace => {
            const key = `${name}/${namespace}`;
            let store = this.#stores.get(key);
            if (store === undefined) {
                store = {};
                this.#stores.set(key, store);
            }
            return new MemoryStorageDriver(store);
        });
        return environment;
    }

    /** Cuts a host off the network or reconnects it. Its nodes keep running and do not notice the cable. */
    setIsolated(name: string, isolated: boolean): void {
        const host = this.#hosts.get(name);
        if (host === undefined) {
            throw new Error(`No simulated host "${name}"`);
        }
        host.isolated = isolated;
        for (const address of host.addresses) {
            if (isolated) {
                this.#isolatedAddresses.add(address);
            } else {
                this.#isolatedAddresses.delete(address);
            }
        }
    }

    /** Erases everything the host `name` stored, as a wiped disk would. */
    clearStorage(name: string): void {
        for (const key of [...this.#stores.keys()]) {
            if (key.startsWith(`${name}/`)) {
                this.#stores.delete(key);
            }
        }
    }

    addressesOf(name: string): string[] {
        return [...(this.#hosts.get(name)?.addresses ?? [])];
    }
}
