import { type ChildProcess, spawn } from "node:child_process";
import { readFileSync, symlinkSync } from "node:fs";
import { join } from "node:path";
import { text } from "node:stream/consumers";

import { FakeBrowser } from "../../src/testing/FakeBrowser.ts";
import { FakeSlackServer } from "../../src/testing/FakeSlackServer.ts";
import { TestHome } from "../../src/testing/TestHome.ts";

import { PtyTerminal } from "./PtyTerminal.ts";

const REPOSITORY = join(import.meta.dirname, "../..");
const TSLACK = join(REPOSITORY, "bin/tslack");

export interface ProcessResult {
    readonly exitCode: number | null;
    readonly stdout: string;
    readonly stderr: string;
}

/**
 * Всё вокруг `tslack`: поддельные Slack и браузер, пустой каталог данных. Окружение процессов собирается с нуля:
 * ни настоящий `terminal-browser`, ни `~/.tslack` из него не видны.
 */
export class World implements AsyncDisposable {
    public readonly slack: FakeSlackServer;
    public readonly browser: FakeBrowser;
    private readonly home = new TestHome();
    private readonly terminals: PtyTerminal[] = [];
    private readonly processes: ChildProcess[] = [];

    private constructor(slack: FakeSlackServer, browser: FakeBrowser) {
        this.slack = slack;
        this.browser = browser;
        // `bin/tslack` ищет node в PATH.
        symlinkSync(process.execPath, join(browser.binDir, "node"));
    }

    public static async create(): Promise<World> {
        return new World(await FakeSlackServer.start(), await FakeBrowser.start());
    }

    /** Лог фонового демона. */
    public get daemonLog(): string {
        return readFileSync(this.home.logPath, "utf8");
    }

    /** В браузере открыта вкладка Slack, и вход в ней выполнен. */
    public signInBrowser(): void {
        this.browser.signIn({ T1: { id: "T1", name: "Fake Workspace", token: "xoxc-fake-ada" } }, "xoxd-fake-ada");
        this.browser.showTabs([{ url: this.slack.webUrl, targetId: "tab-1" }]);
    }

    /** `tslack` в своём терминале. */
    public open(...args: string[]): PtyTerminal {
        return this.openTerminal(TSLACK, args);
    }

    /** Скрипт из `dev` в своём терминале. */
    public openDev(script: string, ...args: string[]): PtyTerminal {
        return this.openTerminal(process.execPath, [join(REPOSITORY, "dev", script), ...args]);
    }

    /** `tslack` без терминала. */
    public run(...args: string[]): Promise<ProcessResult> {
        return this.finish(this.spawn(TSLACK, args));
    }

    /** Скрипт из `dev`; адрес инспектора и прочее – в его stdout. */
    public dev(script: string, ...args: string[]): ChildProcess {
        return this.spawn(process.execPath, [join(REPOSITORY, "dev", script), ...args]);
    }

    public async finish(child: ChildProcess): Promise<ProcessResult> {
        const { stdout, stderr } = child;
        if (stdout === null || stderr === null) throw new Error("у процесса нет stdout или stderr");
        const exitCode = new Promise<number | null>((resolve) => child.once("close", resolve));
        const [out, err] = await Promise.all([text(stdout), text(stderr)]);
        return { exitCode: await exitCode, stdout: out, stderr: err };
    }

    public async [Symbol.asyncDispose](): Promise<void> {
        for (const terminal of this.terminals) terminal[Symbol.dispose]();
        for (const child of this.processes) child.kill("SIGKILL");
        this.home[Symbol.dispose]();
        await this.browser[Symbol.asyncDispose]();
        await this.slack[Symbol.asyncDispose]();
    }

    private get environment(): Record<string, string> {
        return {
            PATH: this.browser.binDir,
            HOME: this.home.dir,
            TZ: "UTC",
            TSLACK_HOME: this.home.dir,
            TSLACK_SLACK_URL: this.slack.apiUrl,
            TSLACK_SLACK_WEB_URL: this.slack.webUrl,
        };
    }

    private openTerminal(file: string, args: readonly string[]): PtyTerminal {
        const terminal = new PtyTerminal(file, args, this.home.dir, this.environment);
        this.terminals.push(terminal);
        return terminal;
    }

    private spawn(file: string, args: readonly string[]): ChildProcess {
        const child = spawn(file, args, {
            cwd: this.home.dir,
            env: this.environment,
            stdio: ["ignore", "pipe", "pipe"],
        });
        this.processes.push(child);
        return child;
    }
}
