import { errorMessage } from "../common/ErrorMessage.ts";
import type { Home } from "../common/Home.ts";

import { DaemonDIToken } from "./Daemon.ts";
import { daemonConfigFromEnvironment } from "./DaemonConfig.ts";
import { createDaemonContainer } from "./DaemonModule.ts";

const STOP_SIGNALS = ["SIGINT", "SIGTERM"] as const;

/** Демон в текущем процессе. Завершается вместе с демоном, возвращает код выхода. */
export async function runDaemon(home: Home, env: NodeJS.ProcessEnv): Promise<number> {
    const daemon = createDaemonContainer({ home, config: daemonConfigFromEnvironment(env) }).get(DaemonDIToken);
    const stop = (): void => void daemon.stop();
    for (const signal of STOP_SIGNALS) process.on(signal, stop);
    try {
        await daemon.start();
        await daemon.stopped;
        return 0;
    } catch (error) {
        process.stderr.write(`tslack: демон не запустился: ${errorMessage(error)}\n`);
        return 1;
    } finally {
        for (const signal of STOP_SIGNALS) process.off(signal, stop);
    }
}
