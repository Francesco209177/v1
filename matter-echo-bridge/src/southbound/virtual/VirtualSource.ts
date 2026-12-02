import { BridgeError } from "../../core/errors.js";
import type { Log } from "../../core/log.js";
import type { DeviceSource, SourceSink } from "../DeviceSource.js";

export interface VirtualDeviceConfig {
    /** Stable key of the virtual device. */
    id: string;
    /** Name the device gets when it is first added. */
    name: string;
}

/**
 * Devices that exist only inside the bridge: switching one changes a value in memory and nothing else.
 *
 * A virtual device takes the plugs out of the picture. If Alexa can switch a virtual device, the path from the Echo
 * to the bridge works, and a plug that still misbehaves has its problem on the bridge-to-plug side.
 */
export class VirtualSource implements DeviceSource {
    readonly kind = "virtual";
    readonly #devices: VirtualDeviceConfig[];
    readonly #log: Log;
    readonly #state = new Map<string, boolean>();
    #sink: SourceSink | undefined;

    constructor(devices: VirtualDeviceConfig[], log: Log) {
        this.#devices = devices;
        this.#log = log;
    }

    async start(sink: SourceSink): Promise<void> {
        this.#sink = sink;
        for (const device of this.#devices) {
            this.#state.set(device.id, false);
            sink.deviceAvailable(
                {
                    sourceKey: device.id,
                    hardwareKey: `virtual:${device.id}`,
                    suggestedName: device.name,
                    kind: "plug",
                    info: { vendorName: "Matter Echo Bridge", productName: "Virtual test plug" },
                },
                { on: false, reachable: true },
            );
        }
        if (this.#devices.length > 0) {
            this.#log.info(`${this.#devices.length} virtual test device(s) available`);
        }
    }

    async stop(): Promise<void> {
        this.#sink = undefined;
    }

    async setOnOff(sourceKey: string, on: boolean): Promise<void> {
        if (!this.#state.has(sourceKey)) {
            throw new BridgeError("device-not-found", `No virtual device "${sourceKey}"`);
        }
        this.#state.set(sourceKey, on);
        this.#sink?.deviceState(sourceKey, { on });
    }

    async forget(sourceKey: string): Promise<void> {
        if (!this.#state.delete(sourceKey)) {
            throw new BridgeError("device-not-found", `No virtual device "${sourceKey}"`);
        }
        this.#sink?.deviceGone(sourceKey, { forget: true });
    }

    status(): Record<string, unknown> {
        return { devices: this.#devices.map(device => ({ ...device, on: this.#state.get(device.id) ?? false })) };
    }
}
