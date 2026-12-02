/**
 * Programmatic entry point: everything needed to embed the bridge in another Node.js program or to add a new
 * source or exposer. The `meb` command is built from the same parts.
 */
export { BridgeApp, type BridgeAppOptions, prepareDefaultEnvironment } from "./app/BridgeApp.js";
export { BRIDGE_VERSION } from "./app/version.js";
export { AdminClient } from "./admin/AdminClient.js";
export { AdminServer } from "./admin/AdminServer.js";
export { BridgeCore, type BridgeCoreOptions, type CommandMetrics } from "./core/BridgeCore.js";
export { adminSocketPath, type BridgeConfig, buildConfig, configWarnings, DEFAULT_CONFIG, loadConfig } from "./core/Config.js";
export { DeviceRegistry } from "./core/DeviceRegistry.js";
export { type BridgeEvent, EventLog } from "./core/EventLog.js";
export { BridgeError, type BridgeErrorCode } from "./core/errors.js";
export type * from "./core/types.js";
export { runDiagnostics, type DiagnosticReport } from "./diagnostics/NetworkDiagnostics.js";
export type { Exposer } from "./northbound/Exposer.js";
export { MatterBridgeExposer } from "./northbound/matter/MatterBridgeExposer.js";
export { WemoExposer } from "./northbound/wemo/WemoExposer.js";
export { MatterTestController } from "./sim/MatterTestController.js";
export { SimulatedNetwork } from "./sim/SimulatedNetwork.js";
export { SimulatedPlug } from "./sim/SimulatedPlug.js";
export type { DeviceSource, SourceSink } from "./southbound/DeviceSource.js";
export { MatterControllerSource } from "./southbound/matter/MatterControllerSource.js";
export { VirtualSource } from "./southbound/virtual/VirtualSource.js";
