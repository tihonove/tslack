import { Home } from "../common/Home.ts";
import { DaemonDIToken } from "./Daemon.ts";
import { daemonConfigFromEnvironment } from "./DaemonConfig.ts";
import { createDaemonContainer } from "./DaemonModule.ts";

const container = createDaemonContainer({
    home: Home.fromEnvironment(process.env),
    config: daemonConfigFromEnvironment(process.env),
});
const daemon = container.get(DaemonDIToken);

process.on("SIGINT", () => void daemon.stop());
process.on("SIGTERM", () => void daemon.stop());

try {
    await daemon.start();
} catch (error) {
    process.stderr.write(`tslack: демон не запустился: ${error instanceof Error ? error.message : String(error)}\n`);
    process.exit(1);
}
await daemon.stopped;
process.exit(0);
