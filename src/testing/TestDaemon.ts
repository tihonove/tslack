import { DaemonClient } from "../client/DaemonClient.ts";
import { DaemonConnector } from "../client/DaemonConnector.ts";
import { ClockDIToken, SystemClock } from "../common/Clock.ts";
import { Home } from "../common/Home.ts";
import { TerminalDIToken } from "../common/Terminal.ts";
import { type BrowserSessionData, BrowserSessionDIToken } from "../daemon/auth/BrowserSession.ts";
import { type Daemon, DaemonDIToken } from "../daemon/Daemon.ts";
import { createDaemonContainer } from "../daemon/DaemonModule.ts";
import { SlackApiDIToken } from "../daemon/slack/SlackApi.ts";

import { FakeSlackApi } from "./FakeSlackApi.ts";
import { TempDir } from "./TempDir.ts";
import { TestClock } from "./TestClock.ts";
import { TestTerminal } from "./TestTerminal.ts";

export interface TestDaemonOptions {
    /** Адрес `FakeSlackServer`: демон ходит в него по HTTP. Без него Slack – `FakeSlackApi` в памяти. */
    readonly slackApiUrl?: string;
    /** Включает способ входа `emulator`. */
    readonly emulatorToken?: string;
}

/** Настоящий демон на сокете во временном каталоге; Slack, браузер, часы и терминал подменены. */
export class TestDaemon implements AsyncDisposable {
    public readonly home: Home;
    public readonly slack = new FakeSlackApi();
    public readonly clock = new TestClock();
    /** Что демон видит во вкладке браузера; `null` – входа в браузере нет. */
    public browser: BrowserSessionData | null = {
        teams: [{ id: "T1", name: "Test Team", token: "xoxc-secret-token" }],
        cookie: "xoxd-secret-cookie",
        userAgent: "TestBrowser/1.0",
    };

    private readonly dir = new TempDir();
    private readonly terminal = new TestTerminal({ tty: false });
    private readonly daemon: Daemon;
    private readonly clients: DaemonClient[] = [];

    private constructor(options: TestDaemonOptions) {
        this.home = new Home(this.dir.path);
        const container = createDaemonContainer({
            home: this.home,
            config: {
                slackApiUrl: options.slackApiUrl ?? "https://slack.test/api/",
                emulatorToken: options.emulatorToken ?? null,
                slackWebUrl: "https://app.slack.com/client",
            },
        });
        if (options.slackApiUrl === undefined) container.bind(SlackApiDIToken, () => this.slack);
        container.bind(BrowserSessionDIToken, () => ({ read: async () => this.browser }));
        container.bind(TerminalDIToken, () => this.terminal);
        container.bind(ClockDIToken, () => this.clock);
        this.daemon = container.get(DaemonDIToken);
    }

    public static async start(options: TestDaemonOptions = {}): Promise<TestDaemon> {
        const daemon = new TestDaemon(options);
        await daemon.daemon.start();
        return daemon;
    }

    /** Весь лог демона. */
    public get log(): string {
        return this.terminal.errors;
    }

    public async connect(): Promise<DaemonClient> {
        const client = await new DaemonConnector(this.home, new SystemClock()).connect();
        this.clients.push(client);
        return client;
    }

    /** Клиент, через которого уже вошли в Slack. */
    public async signIn(): Promise<DaemonClient> {
        const client = await this.connect();
        await client.call("auth.login", { method: "browser", wait: false, team: null });
        return client;
    }

    /** Демон остановился, а его каталог и клиенты остались. */
    public async stop(): Promise<void> {
        await this.daemon.stop();
    }

    public async [Symbol.asyncDispose](): Promise<void> {
        for (const client of this.clients) {
            client.close();
        }
        await this.daemon.stop();
        this.dir[Symbol.dispose]();
    }
}
