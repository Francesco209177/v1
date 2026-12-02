/**
 * Must be the first import of the command-line entry point: it configures the matter.js Node.js platform before any
 * other matter.js module loads.
 *
 * The bridge parses its own command line and configuration file and shuts down in its own order, so the automatic
 * handling matter.js offers for these is switched off.
 */
import { config } from "@matter/nodejs/config";

config.loadProcessArgv = false;
config.loadConfigFile = false;
config.loadProcessEnv = false;
config.trapProcessSignals = false;
