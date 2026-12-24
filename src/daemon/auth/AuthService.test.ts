import { existsSync, readFileSync, statSync, writeFileSync } from "node:fs";

import { afterEach, beforeEach, expect, test, vi } from "vitest";

import type { DaemonClient } from "../../client/DaemonClient.ts";
import type { AuthStatus, LoginResult } from "../../protocol/Protocol.ts";
import { TestDaemon } from "../../testing/TestDaemon.ts";

import type { BrowserSessionData } from "./BrowserSession.ts";

const SESSION: BrowserSessionData = {
    teams: [{ id: "T1", name: "Test Team", token: "xoxc-1" }],
    cookie: "xoxd-1",
    userAgent: "TestBrowser/1.0",
};
const DONE: LoginResult = { kind: "done", status: { state: "signedIn", team: "Test Team", user: "ada" } };

let daemon: TestDaemon;
let client: DaemonClient;

beforeEach(async () => {
    daemon = await TestDaemon.start();
    daemon.browser = null;
    client = await daemon.connect();
});

afterEach(async () => {
    await daemon[Symbol.asyncDispose]();
});

function login(wait: boolean): Promise<LoginResult> {
    return client.call("auth.login", { method: "browser", wait, team: null });
}

/** Демон заглянул в браузер и ждёт следующего раза. */
async function waiting(): Promise<void> {
    await vi.waitFor(() => expect(daemon.clock.pending).toBe(1));
}

test("waits for the session to appear, looking into the browser every second and a half", async () => {
    const result = login(true);
    await waiting();
    daemon.browser = SESSION;

    daemon.clock.advance(1499);
    expect(daemon.clock.pending).toBe(1);
    daemon.clock.advance(1);

    expect(await result).toEqual(DONE);
    expect(daemon.clock.pending).toBe(0);
});

test("a stale browser session is tried once, and the login goes on to wait for a new one", async () => {
    daemon.browser = SESSION;
    daemon.slack.rejectsToken = true;
    const result = login(true);
    await waiting();
    // Slack принял бы и старый токен, но демон его больше не предлагает.
    daemon.slack.rejectsToken = false;
    daemon.clock.advance(1500);
    await waiting();
    expect(await client.call("auth.status", {})).toEqual({ state: "signedOut", team: null, user: null });

    daemon.browser = { ...SESSION, cookie: "xoxd-2" };
    daemon.clock.advance(1500);

    expect(await result).toEqual(DONE);
});

test("gives up after ten minutes", async () => {
    const result = login(true);
    result.catch(() => undefined);
    await waiting();
    daemon.clock.advance(1500);
    await waiting();
    daemon.clock.advance(10 * 60 * 1000 - 1500);

    await expect(result).rejects.toMatchObject({
        code: "login_timeout",
        message: "Не дождался входа в Slack в браузере",
    });
});

test("stops looking into the browser when the client has gone", async () => {
    login(true).catch(() => undefined);
    await waiting();
    client.close();
    await vi.waitFor(() => expect(daemon.log).toContain("#1 disconnected"));

    daemon.clock.advance(1500);

    await vi.waitFor(() => expect(daemon.log).toContain("#1 auth.login failed 1500ms: login_timeout"));
    expect(daemon.clock.pending).toBe(0);
});

test("a workspace that is not in the browser is asked again", async () => {
    daemon.browser = { ...SESSION, teams: [...SESSION.teams, { id: "T2", name: "Second", token: "xoxc-2" }] };

    expect(await client.call("auth.login", { method: "browser", wait: true, team: "T9" })).toEqual({
        kind: "chooseTeam",
        teams: [
            { id: "T1", name: "Test Team" },
            { id: "T2", name: "Second" },
        ],
    });
});

test("a failure other than a rejected token ends the login", async () => {
    daemon.browser = SESSION;
    daemon.slack.failure = "slack_unreachable";

    await expect(login(true)).rejects.toMatchObject({ code: "slack_unreachable" });
});

test.each(["emulator", "password"])("does not offer the %s login outside the emulator", async (method) => {
    await expect(client.call("auth.login", { method, wait: false, team: null })).rejects.toMatchObject({
        code: "unknown_login_method",
        message: `Нет способа входа ${method}`,
    });
});

test("logout forgets the session and tells every window", async () => {
    daemon.browser = SESSION;
    await login(false);
    const window = await daemon.connect();
    const changed = new Promise<AuthStatus>((resolve) => window.on("auth.changed", resolve));

    const signedOut = { state: "signedOut", team: null, user: null };
    expect(await client.call("auth.logout", {})).toEqual(signedOut);

    expect(await changed).toEqual(signedOut);
    expect(existsSync(daemon.home.sessionPath)).toBe(false);
    expect(daemon.log).toMatch(/auth: signedIn \(ada in Test Team\)\n[^]*auth: signedOut\n/);
});

test("logout without a login is fine", async () => {
    expect(await client.call("auth.logout", {})).toMatchObject({ state: "signedOut" });
});

test("a session file that others could read becomes private", async () => {
    writeFileSync(daemon.home.sessionPath, "{}", { mode: 0o644 });
    daemon.browser = SESSION;

    await login(false);

    expect(statSync(daemon.home.sessionPath).mode & 0o777).toBe(0o600);
});

test("calls that need Slack say how to sign in", async () => {
    await expect(client.call("conversation.open", { target: "C01", thread: false })).rejects.toMatchObject({
        code: "not_signed_in",
        message: "Нет входа в Slack. Выполни tslack login",
    });
});

test("two requests rejected at once expire the session once", async () => {
    daemon.browser = SESSION;
    await login(false);
    const changes: AuthStatus[] = [];
    client.on("auth.changed", (status) => changes.push(status));
    daemon.slack.rejectsToken = true;

    const outcomes = await Promise.allSettled([
        client.call("conversation.open", { target: "C01", thread: false }),
        client.call("conversation.open", { target: "C01", thread: false }),
    ]);

    expect(outcomes.map(({ status }) => status)).toEqual(["rejected", "rejected"]);
    expect(changes).toEqual([{ state: "expired", team: "Test Team", user: "ada" }]);
    // После перезапуска демон об этом помнит.
    expect(JSON.parse(readFileSync(daemon.home.sessionPath, "utf8"))).toMatchObject({
        team: "Test Team",
        expired: true,
    });
});

test("an ordinary Slack failure keeps the session", async () => {
    daemon.browser = SESSION;
    await login(false);
    daemon.slack.failure = "slack_error";

    await expect(client.call("conversation.open", { target: "C01", thread: false })).rejects.toMatchObject({
        code: "slack_error",
    });

    expect(await client.call("auth.status", {})).toEqual({ state: "signedIn", team: "Test Team", user: "ada" });
});
