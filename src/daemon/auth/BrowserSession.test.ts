import { afterEach, beforeEach, expect, test, vi } from "vitest";

import { FakeBrowser } from "../../testing/FakeBrowser.ts";
import { TestClock } from "../../testing/TestClock.ts";
import { TestTerminal } from "../../testing/TestTerminal.ts";
import { Log } from "../Log.ts";

import { TerminalBrowserSession } from "./BrowserSession.ts";

const SLACK_TAB = { url: "https://slack.test/client/T1/C1", targetId: "tab-1" };

let browser: FakeBrowser;
let clock: TestClock;
let terminal: TestTerminal;
let session: TerminalBrowserSession;

beforeEach(async () => {
    browser = await FakeBrowser.start();
    vi.stubEnv("PATH", browser.binDir);
    clock = new TestClock();
    terminal = new TestTerminal({ tty: false });
    session = new TerminalBrowserSession(
        { slackApiUrl: "", emulatorToken: null, slackWebUrl: "https://slack.test/client" },
        new Log(terminal, clock),
        clock,
    );
});

afterEach(async () => {
    vi.unstubAllEnvs();
    await browser[Symbol.asyncDispose]();
});

function log(): string[] {
    return terminal.errors.replace(/^\S+ /gm, "").trimEnd().split("\n");
}

test("reads tokens, the d cookie and the user agent from the Slack tab", async () => {
    browser.showTabs([{ url: "https://example.com/", targetId: "tab-0" }, SLACK_TAB]);
    browser.signIn(
        { T1: { id: "T1", name: "First", token: "xoxc-1" }, T2: { id: "T2", token: "xoxc-2" } },
        "xoxd-cookie",
    );

    expect(await session.read()).toEqual({
        teams: [
            { id: "T1", name: "First", token: "xoxc-1" },
            { id: "T2", name: "T2", token: "xoxc-2" },
        ],
        cookie: "xoxd-cookie",
        userAgent: "FakeBrowser/1.0",
    });

    expect(browser.calls).toEqual(["ls --all --json"]);
    expect(browser.requests).toEqual([
        {
            id: 1,
            method: "Runtime.evaluate",
            params: {
                expression: "JSON.stringify([localStorage.getItem('localConfig_v2'), navigator.userAgent])",
                returnByValue: true,
            },
        },
        { id: 2, method: "Network.getCookies", params: { urls: ["https://slack.test/client"] } },
    ]);
    expect(log()).toEqual(["browser: session found (workspaces: 2)"]);
    expect(clock.pending).toBe(0);
    await vi.waitFor(() => expect(browser.connections).toBe(0));
});

test("skips workspaces without an id or a token", async () => {
    browser.showTabs([SLACK_TAB]);
    browser.signIn({ T1: { id: "T1", token: "xoxc-1" }, T2: { id: "T2" }, T3: { token: "xoxc-3" } }, "xoxd-1");

    expect((await session.read())?.teams).toEqual([{ id: "T1", name: "T1", token: "xoxc-1" }]);
});

test("never touches tabs of other sites, broken addresses and tabs it cannot attach to", async () => {
    browser.signIn({ T1: { id: "T1", token: "xoxc-1" } }, "xoxd-1");
    const tabs = [
        { url: "https://app.slack.com/client", targetId: "tab-1" },
        { url: "not a url", targetId: "tab-2" },
        { targetId: "tab-3" },
        { url: "https://slack.test/client" },
    ];
    browser.list(
        JSON.stringify({ browsers: [{ cdpPort: browser.cdpPort, tabs }, { tabs: [SLACK_TAB] }, { cdpPort: 1 }] }),
    );

    expect(await session.read()).toBeNull();

    expect(browser.requests).toEqual([]);
    expect(log()).toEqual(["browser: no tab at https://slack.test (browsers: 3, tabs: 5)"]);
});

test("goes on to the next tab when the first one is not signed in, and logs a picture only once", async () => {
    browser.showTabs([SLACK_TAB]);

    expect(await session.read()).toBeNull();
    expect(await session.read()).toBeNull();
    browser.cookie = "xoxd-1";
    expect(await session.read()).toBeNull();
    browser.signIn({ T1: { id: "T1", token: "xoxc-1" } }, "xoxd-1");
    browser.cookie = null;
    expect(await session.read()).toBeNull();
    browser.cookie = "xoxd-1";
    // Первая вкладка указывает в никуда, вторая – рабочая.
    browser.list(
        JSON.stringify({
            browsers: [
                { cdpPort: 1, tabs: [SLACK_TAB] },
                { cdpPort: browser.cdpPort, tabs: [SLACK_TAB] },
            ],
        }),
    );
    expect(await session.read()).not.toBeNull();

    expect(log()).toEqual([
        "browser: Slack tab has no session yet (workspaces: 0, cookie d: no)",
        "browser: Slack tab has no session yet (workspaces: 0, cookie d: yes)",
        "browser: Slack tab has no session yet (workspaces: 1, cookie d: no)",
        "browser: could not read the Slack tab",
        "browser: session found (workspaces: 1)",
    ]);
});

test("a tab that gives no data is a tab without a session", async () => {
    browser.showTabs([SLACK_TAB]);
    browser.blank = true;

    expect(await session.read()).toBeNull();

    expect(log()).toEqual(["browser: Slack tab has no session yet (workspaces: 0, cookie d: no)"]);
});

test("a local config without workspaces is a tab without a session", async () => {
    browser.showTabs([SLACK_TAB]);
    browser.localConfig = "{}";
    browser.cookie = "xoxd-1";

    expect(await session.read()).toBeNull();
});

test("no running browsers means no session", async () => {
    browser.list("{}");

    expect(await session.read()).toBeNull();

    expect(log()).toEqual(["browser: no tab at https://slack.test (browsers: 0, tabs: 0)"]);
});

test("gives up on a tab that does not answer in five seconds", async () => {
    browser.showTabs([SLACK_TAB]);
    browser.silent = true;

    const reading = session.read();
    await vi.waitFor(() => expect(browser.requests).toHaveLength(1));
    clock.advance(4999);
    expect(terminal.errors).toBe("");
    clock.advance(1);

    expect(await reading).toBeNull();
    expect(log()).toEqual(["browser: could not read the Slack tab"]);
});

test("unreadable tab data does not reach the log", async () => {
    browser.showTabs([SLACK_TAB]);
    browser.localConfig = '{"teams": xoxc-leaked';
    browser.cookie = "xoxd-1";

    expect(await session.read()).toBeNull();

    expect(log()).toEqual(["browser: could not read the Slack tab"]);
});

test.each([
    { problem: "is not installed", prepare: () => vi.stubEnv("PATH", "/nonexistent") },
    { problem: "prints something else", prepare: () => browser.list("usage: ...") },
])("says so when terminal-browser $problem", async ({ prepare }) => {
    prepare();

    await expect(session.read()).rejects.toMatchObject({
        code: "browser_unavailable",
        message: "Не удалось запустить terminal-browser. Он установлен?",
    });
});
