import type { ExposureChannel } from "../core/types.js";

/**
 * A northbound adapter: a way of presenting the bridge's devices to Alexa.
 *
 * An exposer receives the {@link BridgeCore} when it is constructed, shows every device whose record lists its
 * {@link channel} and keeps following the core's events while it runs. Commands it receives go to
 * `BridgeCore.setOnOff`.
 */
export interface Exposer {
    readonly channel: ExposureChannel;

    /** Brings the exposer online with all devices currently exposed on its channel. */
    start(): Promise<void>;

    /** Takes the exposer offline. Its pairing with Alexa is kept. */
    stop(): Promise<void>;

    /** A snapshot for the admin API. Never contains secrets other than the pairing data the user needs to see. */
    status(): Record<string, unknown>;
}
