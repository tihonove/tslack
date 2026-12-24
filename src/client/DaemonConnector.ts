import { spawn } from "node:child_process";
import { closeSync, openSync } from "node:fs";
import { connect, type Socket } from "node:net";
import { fileURLToPath } from "node:url";

import { ClockDIToken, type IClock } from "../common/Clock.ts";
import { Home, HomeDIToken } from "../common/Home.ts";
import { token } from "../di/Container.ts";
import { PROTOCOL_VERSION, RpcError } from "../protocol/Protocol.ts";

import { DaemonClient } from "./DaemonClient.ts";

const START_TIMEOUT_MS = 5000;

/** Подключается к демону; если его нет – запускает в фоне. */
export class DaemonConnector {
    public static dependencies = [HomeDIToken, ClockDIToken] as const;

    private readonly home: Home;
    private readonly clock: IClock;

    public constructor(home: Home, clock: IClock) {
        this.home = home;
        this.clock = clock;
    }

    public async connect(): Promise<DaemonClient> {
        const client = new DaemonClient((await this.tryConnect()) ?? (await this.start()));
        const hello = await client.call("hello", { protocol: PROTOCOL_VERSION });
        if (hello.protocol !== PROTOCOL_VERSION) {
            client.close();
            throw new RpcError(
                "protocol_mismatch",
                `Демон говорит на протоколе ${hello.protocol}, клиент – на ${PROTOCOL_VERSION}. ` +
                    "Перезапусти демон: tslack daemon stop",
            );
        }
        return client;
    }

    /** `null` – демон не запущен. */
    public tryConnect(): Promise<Socket | null> {
        return new Promise<Socket | null>((resolve) => {
            const socket = connect(this.home.socketPath);
            socket.once("connect", () => resolve(socket));
            socket.once("error", () => resolve(null));
        });
    }

    private async start(): Promise<Socket> {
        this.home.ensure();
        const log = openSync(this.home.logPath, "a", 0o600);
        spawn(process.execPath, [fileURLToPath(new URL("../daemon/Main.ts", import.meta.url))], {
            detached: true,
            stdio: ["ignore", log, log],
            env: { ...process.env, TSLACK_HOME: this.home.dir },
        });
        // Stryker disable next-line CallExpression: лишний открытый дескриптор снаружи не виден
        closeSync(log);

        const deadline = this.clock.now() + START_TIMEOUT_MS;
        while (this.clock.now() < deadline) {
            await this.clock.sleep(50);
            const socket = await this.tryConnect();
            if (socket !== null) return socket;
        }
        throw new RpcError("daemon_not_started", `Демон не запустился, см. ${this.home.logPath}`);
    }
}

export const DaemonConnectorDIToken = token<DaemonConnector>("DaemonConnector");
