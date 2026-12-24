import { DaemonClient } from "../client/DaemonClient.ts";
import { DaemonConnector, DaemonConnectorDIToken } from "../client/DaemonConnector.ts";
import { token } from "../di/Container.ts";
import { type AuthStatus, RpcError } from "../protocol/Protocol.ts";
import { ConversationWindow } from "../ui/ConversationWindow.ts";
import { LoginCommand, LoginCommandDIToken } from "./LoginCommand.ts";

const USAGE = `tslack – терминальный клиент Slack

  tslack open <адрес>     окно канала: ссылка Slack или id канала
  tslack thread <ссылка>  окно треда: ссылка на сообщение
  tslack login [способ]   войти в Slack; без способа – меню выбора
  tslack logout           забыть сессию
  tslack status           состояние демона и входа
  tslack daemon           запустить демон в этом терминале
  tslack daemon stop      остановить демон
`;

const AUTH_STATES: Record<AuthStatus["state"], string> = {
    signedOut: "входа нет, выполни tslack login",
    signedIn: "вход выполнен",
    expired: "сессия истекла, выполни tslack login",
};

export class Cli {
    public static dependencies = [DaemonConnectorDIToken, LoginCommandDIToken] as const;

    private readonly connector: DaemonConnector;
    private readonly login: LoginCommand;

    public constructor(connector: DaemonConnector, login: LoginCommand) {
        this.connector = connector;
        this.login = login;
    }

    /** Возвращает код выхода. */
    public async run(args: readonly string[]): Promise<number> {
        try {
            return await this.dispatch(args);
        } catch (error) {
            if (!(error instanceof RpcError)) throw error;
            process.stderr.write(`tslack: ${error.message}\n`);
            return 1;
        }
    }

    private async dispatch(args: readonly string[]): Promise<number> {
        const [command, argument] = args;
        switch (command) {
            case "open":
            case "thread":
                if (argument === undefined) break;
                return await this.withDaemon(async (client) => {
                    const status = await client.call("auth.status", {});
                    if (status.state !== "signedIn") return this.printAuth(status) + 1;
                    await new ConversationWindow(client).run(argument, command === "thread");
                    return 0;
                });
            case "login":
                return await this.withDaemon((client) => this.login.run(client, argument ?? null));
            case "logout":
                return await this.withDaemon(async (client) => this.printAuth(await client.call("auth.logout", {})));
            case "status":
                return await this.withDaemon(async (client) => this.printAuth(await client.call("auth.status", {})));
            case "daemon":
                return argument === "stop" ? await this.stopDaemon() : await this.runDaemon();
            case undefined:
            case "help":
            case "--help":
                process.stdout.write(USAGE);
                return 0;
        }
        process.stderr.write(USAGE);
        return 2;
    }

    private async withDaemon(action: (client: DaemonClient) => Promise<number>): Promise<number> {
        const client = await this.connector.connect();
        try {
            return await action(client);
        } finally {
            client.close();
        }
    }

    private printAuth(status: AuthStatus): number {
        const who = status.team === null ? "" : ` – ${status.user ?? "?"} в ${status.team}`;
        process.stdout.write(`Slack: ${AUTH_STATES[status.state]}${who}\n`);
        return 0;
    }

    private async runDaemon(): Promise<number> {
        await import("../daemon/Main.ts");
        return 0;
    }

    private async stopDaemon(): Promise<number> {
        const socket = await this.connector.tryConnect();
        if (socket === null) {
            process.stdout.write("Демон не запущен\n");
            return 0;
        }
        // Мимо проверки версии: остановить нужно и демон со старым протоколом.
        const client = new DaemonClient(socket);
        await client.call("daemon.stop", {});
        client.close();
        process.stdout.write("Демон остановлен\n");
        return 0;
    }
}

export const CliDIToken = token<Cli>("Cli");
