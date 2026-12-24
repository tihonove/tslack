import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { DaemonClient } from "../client/DaemonClient.ts";
import { DaemonConnector } from "../client/DaemonConnector.ts";
import { Home } from "../common/Home.ts";
import { BrowserSessionDIToken, type BrowserSessionData } from "../daemon/auth/BrowserSession.ts";
import { type Daemon, DaemonDIToken } from "../daemon/Daemon.ts";
import { createDaemonContainer } from "../daemon/DaemonModule.ts";
import { LogDIToken } from "../daemon/Log.ts";
import { SlackApiDIToken } from "../daemon/slack/SlackApi.ts";
import { FakeSlackApi } from "./FakeSlackApi.ts";

/** Настоящий демон на сокете во временном каталоге; Slack и браузер подменены. */
export class TestDaemon {
    public readonly home: Home;
    public readonly slack = new FakeSlackApi();
    /** Что демон видит во вкладке браузера; `null` – входа в браузере нет. */
    public browser: BrowserSessionData | null = null;
    public readonly logLines: string[] = [];

    private readonly daemon: Daemon;
    private readonly clients: DaemonClient[] = [];

    private constructor(home: Home) {
        this.home = home;
        const container = createDaemonContainer({
            home,
            config: { slackApiUrl: null, emulatorToken: null, slackWebUrl: "https://app.slack.com/client" },
        });
        container.bind(SlackApiDIToken, () => this.slack);
        container.bind(BrowserSessionDIToken, () => ({ read: async () => this.browser }));
        container.bind(LogDIToken, () => ({ write: (line: string) => void this.logLines.push(line) }));
        this.daemon = container.get(DaemonDIToken);
    }

    public static async start(): Promise<TestDaemon> {
        const daemon = new TestDaemon(new Home(mkdtempSync(join(tmpdir(), "tslack-test-"))));
        await daemon.daemon.start();
        return daemon;
    }

    public async connect(): Promise<DaemonClient> {
        const client = await new DaemonConnector(this.home).connect();
        this.clients.push(client);
        return client;
    }

    public async stop(): Promise<void> {
        for (const client of this.clients) {
            client.close();
        }
        await this.daemon.stop();
        rmSync(this.home.dir, { recursive: true, force: true });
    }
}
