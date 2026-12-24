import { readFileSync, statSync } from "node:fs";

import { afterEach, beforeEach, expect, test } from "vitest";

import type { Events } from "../protocol/Protocol.ts";
import { textMessage } from "../testing/PlainText.ts";
import { TestDaemon } from "../testing/TestDaemon.ts";

let daemon: TestDaemon;

beforeEach(async () => {
    daemon = await TestDaemon.start();
    daemon.browser = {
        teams: [{ id: "T1", name: "Test Team", token: "xoxc-secret-token" }],
        cookie: "xoxd-secret-cookie",
        userAgent: "TestBrowser/1.0",
    };
    daemon.slack.users.set("U1", "ada").set("U2", "grace");
});

afterEach(async () => {
    await daemon[Symbol.asyncDispose]();
});

test("login takes the session from the browser and keeps it in a private file", async () => {
    const client = await daemon.connect();

    expect(await client.call("auth.status", {})).toEqual({ state: "signedOut", team: null, user: null });
    expect(await client.call("auth.methods", {})).toEqual([{ id: "browser", title: "Сессия из terminal-browser" }]);

    const result = await client.call("auth.login", { method: "browser", wait: false, team: null });

    expect(result).toEqual({ kind: "done", status: { state: "signedIn", team: "Test Team", user: "ada" } });
    expect(statSync(daemon.home.sessionPath).mode & 0o777).toBe(0o600);
    expect(readFileSync(daemon.home.sessionPath, "utf8")).toContain("xoxd-secret-cookie");
});

test("login asks to open the browser when it has no Slack session", async () => {
    daemon.browser = null;
    const client = await daemon.connect();

    const result = await client.call("auth.login", { method: "browser", wait: false, team: null });

    expect(result).toEqual({ kind: "openBrowser", url: "https://app.slack.com/client" });
});

test("login does not accept a browser session that Slack rejects", async () => {
    daemon.slack.rejectsToken = true;
    const client = await daemon.connect();

    const result = await client.call("auth.login", { method: "browser", wait: false, team: null });

    expect(result).toEqual({ kind: "openBrowser", url: "https://app.slack.com/client" });
    expect(await client.call("auth.status", {})).toEqual({ state: "signedOut", team: null, user: null });
});

test("login asks which workspace to use when the browser has several", async () => {
    daemon.browser = {
        teams: [
            { id: "T1", name: "First", token: "xoxc-first" },
            { id: "T2", name: "Second", token: "xoxc-second" },
        ],
        cookie: "xoxd-secret-cookie",
        userAgent: "TestBrowser/1.0",
    };
    const client = await daemon.connect();

    const question = await client.call("auth.login", { method: "browser", wait: false, team: null });
    const answer = await client.call("auth.login", { method: "browser", wait: false, team: "T2" });

    expect(question).toEqual({
        kind: "chooseTeam",
        teams: [
            { id: "T1", name: "First" },
            { id: "T2", name: "Second" },
        ],
    });
    expect(answer).toEqual({ kind: "done", status: { state: "signedIn", team: "Test Team", user: "ada" } });
    expect(readFileSync(daemon.home.sessionPath, "utf8")).toContain("xoxc-second");
});

test("a reply sent from one window reaches another window with the same thread", async () => {
    const root = daemon.slack.add("U2", "Deploy is stuck, <@U1> can you look?", null);
    daemon.slack.add("U1", "On it", root.ts ?? null);
    const link = `https://team.slack.com/archives/C01/p${(root.ts ?? "").replace(".", "")}`;
    const sender = await daemon.connect();
    const watcher = await daemon.connect();
    await sender.call("auth.login", { method: "browser", wait: false, team: null });

    const snapshot = await sender.call("conversation.open", { target: link, thread: true });
    await watcher.call("conversation.open", { target: link, thread: true });
    const received = new Promise<Events["conversation.message"]>((resolve) => {
        watcher.on("conversation.message", resolve);
    });
    const sent = await sender.call("conversation.send", { ref: snapshot.ref, text: "Fixed" });

    expect(snapshot).toEqual({
        ref: { channel: "C01", threadTs: "1700000000.000100" },
        title: "#general › тред",
        messages: [
            {
                ...textMessage("1700000000.000100", { id: "U2", name: "grace" }, ""),
                blocks: [
                    {
                        kind: "text",
                        prefix: "",
                        spans: [
                            { text: "Deploy is stuck, " },
                            { text: "@ada", mention: "me" },
                            { text: " can you look?" },
                        ],
                    },
                ],
            },
            textMessage("1700000001.000100", { id: "U1", name: "ada" }, "On it"),
        ],
    });
    expect(sent).toEqual(textMessage("1700000002.000100", { id: "U1", name: "ada" }, "Fixed"));
    expect(await received).toEqual({ ref: { channel: "C01", threadTs: "1700000000.000100" }, message: sent });
    expect(daemon.log).toMatch(/#1 conversation\.send ok \d+ms/);
    expect(daemon.log).toContain("event conversation.message → #1 #2");
    expect(daemon.log).not.toMatch(/Fixed|Deploy is stuck/);
});

test("a token rejected by Slack marks the session expired and never reaches the log", async () => {
    const client = await daemon.connect();
    await client.call("auth.login", { method: "browser", wait: false, team: null });
    const changed = new Promise<Events["auth.changed"]>((resolve) => {
        client.on("auth.changed", resolve);
    });
    daemon.slack.rejectsToken = true;

    await expect(client.call("conversation.open", { target: "C01", thread: false })).rejects.toMatchObject({
        code: "auth_expired",
    });

    expect(await changed).toEqual({ state: "expired", team: "Test Team", user: "ada" });
    await expect(client.call("conversation.open", { target: "C01", thread: false })).rejects.toMatchObject({
        code: "not_signed_in",
    });
    expect(daemon.log).toContain("auth_expired");
    expect(daemon.log).not.toMatch(/xoxc-secret-token|xoxd-secret-cookie/);
});
