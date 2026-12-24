import { Home, HomeDIToken } from "../common/Home.ts";
import { token } from "../di/Container.ts";
import { PROTOCOL_VERSION } from "../protocol/Protocol.ts";
import { DaemonApi, DaemonApiDIToken } from "./DaemonApi.ts";
import { Log, LogDIToken } from "./Log.ts";
import { RpcServer, RpcServerDIToken } from "./RpcServer.ts";

export class Daemon {
    public static dependencies = [HomeDIToken, RpcServerDIToken, DaemonApiDIToken, LogDIToken] as const;

    /** Завершается, когда демон остановлен. */
    public readonly stopped: Promise<void>;
    private readonly home: Home;
    private readonly rpc: RpcServer;
    private readonly api: DaemonApi;
    private readonly log: Log;
    private resolveStopped: () => void = () => undefined;

    public constructor(home: Home, rpc: RpcServer, api: DaemonApi, log: Log) {
        this.home = home;
        this.rpc = rpc;
        this.api = api;
        this.log = log;
        this.stopped = new Promise<void>((resolve) => {
            this.resolveStopped = resolve;
        });
    }

    public async start(): Promise<void> {
        this.rpc.handle("hello", () => ({ protocol: PROTOCOL_VERSION, pid: process.pid }));
        this.rpc.handle("daemon.stop", () => {
            // Сначала ответ, потом остановка: иначе клиент не дождётся результата.
            setImmediate(() => void this.stop());
            return null;
        });
        this.api.register();
        this.home.ensure();
        await this.rpc.listen(this.home.socketPath);
        this.log.write(`listening on ${this.home.socketPath}`);
    }

    public async stop(): Promise<void> {
        await this.rpc.close();
        this.log.write("stopped");
        this.resolveStopped();
    }
}

export const DaemonDIToken = token<Daemon>("Daemon");
