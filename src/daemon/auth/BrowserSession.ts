import { execFile } from "node:child_process";
import { promisify } from "node:util";

import { ClockDIToken, type IClock } from "../../common/Clock.ts";
import { token } from "../../di/Container.ts";
import { RpcError } from "../../protocol/Protocol.ts";
import { type DaemonConfig, DaemonConfigDIToken } from "../DaemonConfig.ts";
import { Log, LogDIToken } from "../Log.ts";

export interface BrowserTeam {
    readonly id: string;
    readonly name: string;
    readonly token: string;
}

export interface BrowserSessionData {
    readonly teams: readonly BrowserTeam[];
    readonly cookie: string;
    readonly userAgent: string;
}

/** Граница с браузером, в котором пользователь вошёл в Slack. */
export interface IBrowserSession {
    /** `null` – вкладки Slack нет или в ней ещё не вошли. */
    read(): Promise<BrowserSessionData | null>;
}

interface BrowserList {
    readonly browsers?: readonly {
        readonly cdpPort?: number;
        readonly tabs?: readonly { readonly url?: string; readonly targetId?: string }[];
    }[];
}

interface LocalConfig {
    readonly teams?: Record<string, { readonly id?: string; readonly name?: string; readonly token?: string }>;
}

const CDP_TIMEOUT_MS = 5000;

/** Берёт токены и куку `d` из вкладки Slack в `terminal-browser` по протоколу отладки Chrome. */
export class TerminalBrowserSession implements IBrowserSession {
    public static dependencies = [DaemonConfigDIToken, LogDIToken, ClockDIToken] as const;

    private readonly config: DaemonConfig;
    private readonly log: Log;
    private readonly clock: IClock;
    private lastReport: string | null = null;

    public constructor(config: DaemonConfig, log: Log, clock: IClock) {
        this.config = config;
        this.log = log;
        this.clock = clock;
    }

    public async read(): Promise<BrowserSessionData | null> {
        const origin = new URL(this.config.slackWebUrl).origin;
        const browsers = (await this.listBrowsers()).browsers ?? [];
        let tabs = 0;
        let slackTabFound = false;
        for (const browser of browsers) {
            for (const tab of browser.tabs ?? []) {
                tabs++;
                if (browser.cdpPort === undefined || tab.targetId === undefined) continue;
                if (URL.parse(String(tab.url))?.origin !== origin) continue;
                slackTabFound = true;
                const data = await this.readTab(`ws://127.0.0.1:${browser.cdpPort}/devtools/page/${tab.targetId}`);
                if (data !== null) {
                    this.report(`session found (workspaces: ${data.teams.length})`);
                    return data;
                }
            }
        }
        if (!slackTabFound) this.report(`no tab at ${origin} (browsers: ${browsers.length}, tabs: ${tabs})`);
        return null;
    }

    /** Вход опрашивает браузер раз в секунду-две: в лог идёт только смена картины. Значений из вкладки тут нет. */
    private report(line: string): void {
        if (line === this.lastReport) return;
        this.lastReport = line;
        this.log.write(`browser: ${line}`);
    }

    private async listBrowsers(): Promise<BrowserList> {
        try {
            const { stdout } = await promisify(execFile)("terminal-browser", ["ls", "--all", "--json"]);
            return JSON.parse(stdout) as BrowserList;
        } catch {
            throw new RpcError("browser_unavailable", "Не удалось запустить terminal-browser. Он установлен?");
        }
    }

    private async readTab(url: string): Promise<BrowserSessionData | null> {
        const socket = new WebSocket(url);
        try {
            await new Promise<void>((resolve, reject) => {
                socket.addEventListener("open", () => resolve());
                socket.addEventListener("error", reject);
            });
            const page = (await this.command(socket, 1, "Runtime.evaluate", {
                expression: "JSON.stringify([localStorage.getItem('localConfig_v2'), navigator.userAgent])",
                returnByValue: true,
            })) as { result?: { value?: string } };
            const cookies = (await this.command(socket, 2, "Network.getCookies", {
                urls: [this.config.slackWebUrl],
            })) as { cookies?: readonly { name: string; value: string }[] };

            const [storage, userAgent] = JSON.parse(page.result?.value ?? "[]") as [string | null, string];
            const config = JSON.parse(storage ?? "{}") as LocalConfig;
            const teams = Object.values(config.teams ?? {}).flatMap((team) =>
                team.id && team.token ? [{ id: team.id, name: team.name ?? team.id, token: team.token }] : [],
            );
            const cookie = cookies.cookies?.find((candidate) => candidate.name === "d")?.value;
            if (teams.length > 0 && cookie !== undefined) return { teams, cookie, userAgent };
            this.report(
                `Slack tab has no session yet (workspaces: ${teams.length}, cookie d: ${cookie === undefined ? "no" : "yes"})`,
            );
            return null;
        } catch {
            // Текст ошибки не пишем: при сбое разбора в нём кусок содержимого вкладки.
            this.report("could not read the Slack tab");
            return null;
        } finally {
            socket.close();
        }
    }

    private command(socket: WebSocket, id: number, method: string, params: object): Promise<unknown> {
        return new Promise<unknown>((resolve, reject) => {
            const cancelTimeout = this.clock.after(CDP_TIMEOUT_MS, reject);
            socket.addEventListener("message", (event) => {
                const reply = JSON.parse(String(event.data)) as { id?: number; result?: unknown };
                if (reply.id !== id) return;
                cancelTimeout();
                resolve(reply.result);
            });
            socket.send(JSON.stringify({ id, method, params }));
        });
    }
}

export const BrowserSessionDIToken = token<IBrowserSession>("BrowserSession");
