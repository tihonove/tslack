import { afterEach, beforeEach, expect, test, vi } from "vitest";

import type { IDaemonClient } from "../client/DaemonClient.ts";
import { FakeBrowser } from "../testing/FakeBrowser.ts";
import { TestCli } from "../testing/TestCli.ts";
import { TestDaemon } from "../testing/TestDaemon.ts";
import { TestTerminal } from "../testing/TestTerminal.ts";

import { InlineSelect } from "./InlineSelect.ts";
import { LoginCommand } from "./LoginCommand.ts";

let browser: FakeBrowser;
let daemon: TestDaemon;
let cli: TestCli;

beforeEach(async () => {
    browser = await FakeBrowser.start();
    vi.stubEnv("PATH", browser.binDir);
    daemon = await TestDaemon.start();
    cli = new TestCli(daemon.home);
});

afterEach(async () => {
    vi.unstubAllEnvs();
    await daemon[Symbol.asyncDispose]();
    await browser[Symbol.asyncDispose]();
});

async function prompt(title: string): Promise<void> {
    await vi.waitFor(() => expect(cli.terminal.output).toContain(`${title}\x1b[0m  `));
}

test("the menu offers the ways to sign in", async () => {
    const exitCode = cli.run("login");
    await prompt("Способ входа");
    expect(cli.terminal.output).toContain("❯ Сессия из terminal-browser");
    cli.terminal.type("\r");

    expect(await exitCode).toBe(0);
    expect(cli.terminal.output).toContain("Вошёл как ada в Test Team\n");
    expect(browser.calls).toEqual([]);
});

test("cancelling the menu leaves everything as it was", async () => {
    const exitCode = cli.run("login");
    await prompt("Способ входа");
    cli.terminal.type("q");

    expect(await exitCode).toBe(1);
    expect(daemon.log).not.toContain("auth.login");
});

test("opens the browser pane and waits for the user to sign in there", async () => {
    const session = daemon.browser;
    daemon.browser = null;

    const exitCode = cli.run("login", "browser");
    await vi.waitFor(() => expect(daemon.clock.pending).toBe(1));
    daemon.browser = session;
    daemon.clock.advance(1500);

    expect(await exitCode).toBe(0);
    expect(cli.terminal.output).toBe(
        "Открываю Slack в terminal-browser. Войди в воркспейс – дальше всё произойдёт само.\n" +
            "Вошёл как ada в Test Team\n",
    );
    await vi.waitFor(() => expect(browser.calls).toEqual(["open https://app.slack.com/client --split right"]));
});

test("says how to open the browser by hand when the pane does not open", async () => {
    vi.stubEnv("PATH", "/nonexistent");
    daemon.browser = null;

    const exitCode = cli.run("login", "browser");
    await vi.waitFor(() =>
        expect(cli.terminal.output).toContain(
            "Не получилось открыть панель. Открой сам: terminal-browser open https://app.slack.com/client\n",
        ),
    );
    daemon.browser = { teams: [{ id: "T1", name: "Test Team", token: "xoxc-1" }], cookie: "xoxd-1", userAgent: "T" };
    await vi.waitFor(() => expect(daemon.clock.pending).toBe(1));
    daemon.clock.advance(1500);

    expect(await exitCode).toBe(0);
});

test.each([
    { keys: "j", answer: "\r", exitCode: 0, tail: "Вошёл как ada в Test Team\n" },
    { keys: "", answer: "q", exitCode: 1, tail: "отменено\n\x1b[?25h" },
])("asks for the workspace when there are several: $tail", async ({ keys, answer, exitCode, tail }) => {
    daemon.browser = {
        teams: [
            { id: "T1", name: "First", token: "xoxc-1" },
            { id: "T2", name: "Second", token: "xoxc-2" },
        ],
        cookie: "xoxd-1",
        userAgent: "T",
    };
    const authTest = vi.spyOn(daemon.slack, "authTest");

    const result = cli.run("login", "browser");
    await prompt("Воркспейс");
    if (keys !== "") {
        cli.terminal.type(keys);
        await vi.waitFor(() => expect(cli.terminal.output).toContain("❯ Second"));
    }
    cli.terminal.type(answer);

    expect(await result).toBe(exitCode);
    expect(cli.terminal.output.endsWith(tail)).toBe(true);
    expect(cli.terminal.errors).toBe("");
    expect(authTest).toHaveBeenCalledTimes(exitCode === 0 ? 1 : 0);
});

test("a login that did not finish is an error", async () => {
    const terminal = new TestTerminal({ tty: true });
    // Вкладку закрыли между вопросом о воркспейсе и ответом на него.
    const answers = [
        [],
        { kind: "chooseTeam", teams: [{ id: "T1", name: "First" }] },
        { kind: "openBrowser", url: "https://app.slack.com/client" },
    ];
    const calls: unknown[] = [];
    const client = {
        call: (_method: string, params: unknown) => {
            calls.push(params);
            return Promise.resolve(answers.shift());
        },
        on: () => () => undefined,
    } as IDaemonClient;

    const exitCode = new LoginCommand(new InlineSelect(terminal), terminal).run(client, "browser");
    await vi.waitFor(() => expect(terminal.output).toContain("❯ First"));
    terminal.type("\r");

    expect(await exitCode).toBe(1);
    expect(terminal.errors).toBe("tslack: вход не завершён\n");
    expect(calls.at(-1)).toEqual({ method: "browser", wait: false, team: "T1" });
});
