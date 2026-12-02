/**
 * Core data model shared by the southbound sources (where devices come from), the registry and the northbound
 * exposers (how devices are presented to Alexa).
 */

/** What a device is, as far as on/off control is concerned. */
export type DeviceKind = "plug" | "light";

/** Northbound channels a device can be exposed through. */
export type ExposureChannel = "matter" | "wemo";

/** Descriptive data about a device. Never used as an identity. */
export interface DeviceInfo {
    vendorName?: string;
    productName?: string;
    serialNumber?: string;
    softwareVersion?: string;
    vendorId?: number;
    productId?: number;
}

/**
 * A controllable unit as a southbound source describes it: one on/off function. A power strip with three sockets
 * is three source devices.
 */
export interface SourceDevice {
    /** Unique within its source and stable for as long as the device stays paired with it. */
    sourceKey: string;
    /**
     * Identity of the physical unit that survives a factory reset and a new pairing (serial number, MAC address).
     * The registry uses it to recognise a device that comes back under a new {@link sourceKey}, so that Alexa keeps
     * seeing one device rather than a duplicate.
     */
    hardwareKey?: string;
    /** Name to use when the user has not chosen one. */
    suggestedName: string;
    kind: DeviceKind;
    info: DeviceInfo;
}

/** State a source reports for a device. */
export interface SourceDeviceState {
    /** `undefined` while the source has never learned the state. */
    on?: boolean;
    reachable: boolean;
}

/** Persisted description of a bridged device. */
export interface DeviceRecord {
    /** Stable bridge-wide id. Everything northbound derives its identifiers from this. */
    id: string;
    /** Kind of the source that owns the device, e.g. "matter" or "virtual". */
    source: string;
    sourceKey: string;
    hardwareKey?: string;
    /** Name shown to Alexa. */
    name: string;
    kind: DeviceKind;
    /** Channels this device is exposed through. Empty means known but hidden from Alexa. */
    exposure: ExposureChannel[];
    /**
     * Small number allocated once per device and never reused. The WeMo emulation derives the device's TCP port
     * from it, and Alexa identifies an emulated device by that port.
     */
    slot: number;
    createdAt: string;
    info: DeviceInfo;
}

/** State of a device while the bridge runs. Not persisted. */
export interface DeviceRuntimeState {
    on: boolean | undefined;
    reachable: boolean;
    /** Epoch milliseconds of the last change of {@link on}. */
    lastChangeAt?: number;
    /** Epoch milliseconds of the last time the source reported the device reachable. */
    lastSeenAt?: number;
    /** The last communication problem, cleared by the next successful command or report. */
    lastError?: string;
}

/** A device together with its current state. */
export interface BridgeDevice {
    readonly record: DeviceRecord;
    readonly state: DeviceRuntimeState;
}

/** Which aspects of a device changed in a {@link BridgeCoreEvents.deviceUpdated} event. */
export interface DeviceChange {
    on?: boolean;
    reachable?: boolean;
    name?: boolean;
    exposure?: boolean;
    info?: boolean;
}

/** Who asked for a state change. Recorded in the event log. */
export type CommandOrigin = "matter" | "wemo" | "admin" | "test";

export interface BridgeCoreEvents {
    deviceAdded: [device: BridgeDevice];
    deviceRemoved: [device: BridgeDevice];
    deviceUpdated: [device: BridgeDevice, change: DeviceChange];
}
