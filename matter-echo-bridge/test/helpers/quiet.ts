import { Logger } from "@matter/main";

// Tests are quiet unless MEB_TEST_LOG names a matter.js log level.
Logger.level = process.env.MEB_TEST_LOG ?? "fatal";
