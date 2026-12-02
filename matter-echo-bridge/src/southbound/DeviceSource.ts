import type { SourceDevice, SourceDeviceState } from "../core/types.js";

/**
 * What a source tells the bridge about its devices. Implemented by the bridge core.
 *
 * Calls are synchronous and must not throw into the source; the core handles its own failures.
 */
export interface SourceSink {
    /**
     * A device exists and the source can address it. Called once per device after the source starts, again whenever
     * its description changes, and after a new pairing.
     */
    deviceAvailable(device: SourceDevice, state: SourceDeviceState): void;

    /** The on/off state or the reachability of a device changed. */
    deviceState(sourceKey: string, state: Partial<SourceDeviceState>): void;

    /**
     * The source can no longer address the device. With `forget` the device was unpaired on purpose and the bridge
     * drops it; without, it only becomes unreachable and keeps its identity.
     */
    deviceGone(sourceKey: string, options: { forget: boolean }): void;
}

export interface ForgetOptions {
    force: boolean;
    localOnly?: boolean;
}

/**
 * A southbound adapter: something that owns real devices and can switch them.
 *
 * The Matter controller is one source; virtual test devices are another. A new protocol is added by implementing
 * this interface, with no change to the core or to the northbound side.
 */
export interface DeviceSource {
    /** Short identifier stored with each device, e.g. "matter". Must never change for an existing installation. */
    readonly kind: string;

    /** Starts the source. Devices it already knows are reported to `sink` during or soon after this call. */
    start(sink: SourceSink): Promise<void>;

    /** Stops the source and releases its resources. Devices stay paired. */
    stop(): Promise<void>;

    /**
     * Switches a device and resolves once the device confirmed. Rejects when the device does not confirm.
     *
     * The core applies its own deadline and aborts `signal` when it passes. A source must then stop trying to
     * deliver the command: a command the user was told had failed must not switch the device seconds later, and it
     * must not hold up the commands that follow.
     */
    setOnOff(sourceKey: string, on: boolean, signal?: AbortSignal): Promise<void>;

    /**
     * Unpairs a device from the source. With `force` the local pairing is dropped even when the device cannot be
     * told about it. With `localOnly` the device is not contacted at all: only the source's own record of the
     * pairing is deleted. Unpairing a multi-socket unit removes all of its sockets.
     */
    forget(sourceKey: string, options: ForgetOptions): Promise<void>;

    /**
     * Source keys of the devices that share a physical unit with `sourceKey`, itself included. A source whose
     * devices are all independent can leave this out.
     */
    unitOf?(sourceKey: string): string[];

    /** A snapshot for the admin API. Never contains secrets. */
    status(): Record<string, unknown>;
}
