import { execFile } from "node:child_process";
import { promisify } from "node:util";

import { token } from "../../di/Container.ts";
import { RpcError } from "../../protocol/Protocol.ts";
import { type DaemonConfig, DaemonConfigDIToken } from "../DaemonConfig.ts";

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
    public static dependencies = [DaemonConfigDIToken] as const;

    private readonly config: DaemonConfig;

    public constructor(config: DaemonConfig) {
        this.config = config;
    }

    public async read(): Promise<BrowserSessionData | null> {
        const origin = new URL(this.config.slackWebUrl).origin;
        for (const browser of (await this.listBrowsers()).browsers ?? []) {
            for (const tab of browser.tabs ?? []) {
                if (browser.cdpPort === undefined || tab.targetId === undefined) continue;
                if (!URL.canParse(tab.url ?? "") || new URL(tab.url ?? "").origin !== origin) continue;
                const data = await this.readTab(`ws://127.0.0.1:${browser.cdpPort}/devtools/page/${tab.targetId}`);
                if (data !== null) return data;
            }
        }
        return null;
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
                socket.addEventListener("error", () => reject(new Error("cdp connection failed")));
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
            return teams.length === 0 || cookie === undefined ? null : { teams, cookie, userAgent };
        } catch {
            return null;
        } finally {
            socket.close();
        }
    }

    private command(socket: WebSocket, id: number, method: string, params: object): Promise<unknown> {
        return new Promise<unknown>((resolve, reject) => {
            const timer = setTimeout(() => reject(new Error("cdp timeout")), CDP_TIMEOUT_MS);
            const onMessage = (event: MessageEvent): void => {
                const reply = JSON.parse(String(event.data)) as { id?: number; result?: unknown };
                if (reply.id !== id) return;
                clearTimeout(timer);
                socket.removeEventListener("message", onMessage);
                resolve(reply.result);
            };
            socket.addEventListener("message", onMessage);
            socket.send(JSON.stringify({ id, method, params }));
        });
    }
}

export const BrowserSessionDIToken = token<IBrowserSession>("BrowserSession");
