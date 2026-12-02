import { type Environment, Seconds, ServerNode } from "@matter/main";
import { BridgedDeviceBasicInformationClient } from "@matter/main/behaviors/bridged-device-basic-information";
import { OnOffClient } from "@matter/main/behaviors/on-off";
import { type ClientNode, ControllerBehavior, NodeConnectionState } from "@matter/main/node";

/** A bridged device as a controller on the Alexa side of the bridge sees it. */
export interface ControllerDeviceView {
    endpoint: number;
    label: string;
    reachable: boolean;
    on: boolean | undefined;
}

/**
 * A Matter controller that plays the role of the Echo.
 *
 * Like Alexa it commissions the bridge over the IP network with the setup code, subscribes to everything and then
 * relies on that subscription for state: {@link devices} answers from the subscription cache without asking the
 * bridge. The tests and the `selftest` command use it to check what a real controller would observe.
 */
export class MatterTestController {
    readonly #node: ServerNode;
    #bridge: ClientNode | undefined;

    private constructor(node: ServerNode) {
        this.#node = node;
    }

    static async create(
        environment: Environment,
        options?: { id?: string; fabricLabel?: string; port?: number },
    ): Promise<MatterTestController> {
        const node = await ServerNode.create(ServerNode.RootEndpoint.with(ControllerBehavior), {
            id: options?.id ?? "test-controller",
            environment,
            commissioning: { enabled: false },
            network: { port: options?.port ?? 5540 },
            controller: { adminFabricLabel: options?.fabricLabel ?? "Test Controller" },
        });
        const controller = new MatterTestController(node);
        controller.#bridge = node.peers.commissioned[0];
        await node.start();
        return controller;
    }

    /** True once a bridge was commissioned, in this run or in an earlier one with the same storage. */
    get paired(): boolean {
        return this.#bridge !== undefined;
    }

    /** True while the subscription to the bridge is alive. */
    get connected(): boolean {
        return this.#bridge?.lifecycle.connectionState === NodeConnectionState.Connected;
    }

    /** Commissions the bridge with its manual pairing code or QR payload. */
    async commission(pairingCode: string, timeoutSeconds = 60): Promise<void> {
        if (this.#bridge !== undefined) {
            throw new Error("This test controller is already paired with a bridge");
        }
        this.#bridge = await this.#node.peers.commission({ pairingCode, timeout: Seconds(timeoutSeconds) });
    }

    /** The bridged devices as currently known from the subscription. */
    devices(): ControllerDeviceView[] {
        const bridge = this.#bridge;
        if (bridge === undefined) {
            return [];
        }
        const views: ControllerDeviceView[] = [];
        for (const endpoint of bridge.endpoints) {
            const bridged = endpoint.maybeStateOf(BridgedDeviceBasicInformationClient);
            if (bridged === undefined || endpoint.maybeNumber === undefined) {
                continue;
            }
            views.push({
                endpoint: endpoint.number,
                label: bridged.nodeLabel ?? "",
                reachable: bridged.reachable,
                on: endpoint.maybeStateOf(OnOffClient)?.onOff,
            });
        }
        return views.sort((a, b) => a.endpoint - b.endpoint);
    }

    device(label: string): ControllerDeviceView | undefined {
        return this.devices().find(device => device.label === label);
    }

    /** Sends On or Off to the bridged device with the given label and resolves when the bridge answered. */
    async setOnOff(label: string, on: boolean): Promise<void> {
        const commands = this.#endpointOf(label).commandsOf(OnOffClient);
        if (on) {
            await commands.on();
        } else {
            await commands.off();
        }
    }

    async toggle(label: string): Promise<void> {
        await this.#endpointOf(label).commandsOf(OnOffClient).toggle();
    }

    /** Removes the bridge from this controller's fabric, as "remove device" in the Alexa app does. */
    async unpair(): Promise<void> {
        const bridge = this.#bridge;
        this.#bridge = undefined;
        await bridge?.decommission();
    }

    async close(): Promise<void> {
        await this.#node.close();
    }

    #endpointOf(label: string) {
        const view = this.device(label);
        const endpoint = view === undefined ? undefined : this.#bridge?.parts.get(view.endpoint);
        if (endpoint === undefined) {
            // Bridged endpoints are children of the aggregator, so look through all endpoints of the node.
            const found = [...(this.#bridge?.endpoints ?? [])].find(
                candidate => candidate.maybeNumber !== undefined && candidate.number === view?.endpoint,
            );
            if (found === undefined) {
                throw new Error(`The controller sees no bridged device labelled "${label}"`);
            }
            return found;
        }
        return endpoint;
    }
}

/** Polls `condition` until it holds. Rejects with `description` when it does not within `timeoutMs`. */
export async function waitFor(
    condition: () => boolean,
    description: string,
    timeoutMs = 15_000,
    intervalMs = 25,
): Promise<void> {
    const deadline = Date.now() + timeoutMs;
    for (;;) {
        if (condition()) {
            return;
        }
        if (Date.now() > deadline) {
            throw new Error(`Timed out after ${timeoutMs} ms waiting for ${description}`);
        }
        await new Promise(resolve => setTimeout(resolve, intervalMs));
    }
}
