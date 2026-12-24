import { afterEach, beforeEach, expect, test } from "vitest";

import type { DaemonClient } from "../client/DaemonClient.ts";
import { FakeSlackServer } from "../testing/FakeSlackServer.ts";
import { plainText } from "../testing/PlainText.ts";
import { ShortWaits } from "../testing/ShortWaits.ts";
import { TestDaemon } from "../testing/TestDaemon.ts";

/** Демон целиком: запросы уходят в поддельный Slack по HTTP, с токеном и кукой из браузера. */
let slack: FakeSlackServer;
let daemon: TestDaemon;
let client: DaemonClient;

beforeEach(async () => {
    slack = await FakeSlackServer.start();
    daemon = await TestDaemon.start({ slackApiUrl: slack.apiUrl });
    daemon.browser = {
        teams: [{ id: "T1", name: "Fake Workspace", token: "xoxc-fake-ada" }],
        cookie: "xoxd-fake-ada",
        userAgent: "TestBrowser/1.0",
    };
    client = await daemon.signIn();
});

afterEach(async () => {
    await daemon[Symbol.asyncDispose]();
    await slack[Symbol.asyncDispose]();
});

test("reads a thread and replies to it", async () => {
    const root = await slack.post("grace", "Is the <https://example.com/42|build> red &amp; broken?");

    const { ref } = await client.call("conversation.open", { target: slack.link(root), thread: true });
    await client.call("conversation.send", { ref, text: "Fixed" });
    const snapshot = await client.call("conversation.open", { target: slack.link(root), thread: true });

    expect(snapshot.title).toBe("#general › тред");
    expect(snapshot.messages.map((message) => [message.author.name, plainText(message)])).toEqual([
        ["grace", "Is the build red & broken?"],
        ["ada", "Fixed"],
    ]);
});

test("the emulator login needs no browser", async () => {
    await using own = await TestDaemon.start({ slackApiUrl: slack.apiUrl, emulatorToken: "xoxp-fake-grace" });
    own.browser = null;
    const window = await own.connect();

    expect(await window.call("auth.login", { method: "browser", wait: false, team: null })).toMatchObject({
        kind: "openBrowser",
    });

    expect(await window.call("auth.login", { method: "emulator", wait: false, team: null })).toEqual({
        kind: "done",
        status: { state: "signedIn", team: "Fake Workspace", user: "grace" },
    });
    expect(slack.requests.at(-1)).toMatchObject({ token: "xoxp-fake-grace", cookie: null });
});

test("a revoked token expires the session; a new login brings it back", async () => {
    slack.revoke("xoxc-fake-ada");

    await expect(client.call("conversation.open", { target: slack.general, thread: false })).rejects.toMatchObject({
        code: "auth_expired",
    });
    expect(await client.call("auth.status", {})).toMatchObject({ state: "expired" });

    daemon.browser = {
        teams: [{ id: "T1", name: "Fake Workspace", token: "xoxp-fake-ada" }],
        cookie: "xoxd-new",
        userAgent: "TestBrowser/1.0",
    };
    await client.call("auth.login", { method: "browser", wait: false, team: null });

    expect(await client.call("conversation.open", { target: slack.general, thread: false })).toMatchObject({
        title: "#general",
    });
});

test("a rate limit only delays the answer", async () => {
    using short = new ShortWaits();
    slack.fail({ kind: "rateLimit", retryAfter: 20 }, "conversations.history");

    expect(await client.call("conversation.open", { target: slack.general, thread: false })).toMatchObject({
        title: "#general",
    });

    expect(short.waits).toContain(20_000);
});

test("when Slack is unreachable the call fails and the session stays", async () => {
    using short = new ShortWaits();
    slack.fail({ kind: "drop", delivered: false }, "conversations.history", 3);

    await expect(client.call("conversation.open", { target: slack.general, thread: false })).rejects.toMatchObject({
        code: "slack_unreachable",
    });

    expect(await client.call("auth.status", {})).toMatchObject({ state: "signedIn" });
});

test("neither credentials nor message text get into the log, whatever happens", async () => {
    using short = new ShortWaits();
    const open = { target: slack.general, thread: false };
    const ref = { channel: slack.general, threadTs: null };
    await client.call("conversation.send", { ref, text: "private words" });
    await client.call("conversation.open", open);
    slack.fail({ kind: "drop", delivered: false }, "conversations.info", 3);
    await client.call("conversation.open", open).catch(() => undefined);
    slack.fail({ kind: "error", error: "fatal_error" }, "chat.postMessage");
    await client.call("conversation.send", { ref, text: "private words" }).catch(() => undefined);
    slack.revoke("xoxc-fake-ada");
    await client.call("conversation.open", open).catch(() => undefined);
    await client.call("auth.logout", {});

    expect(daemon.log).toContain("fatal_error");
    expect(daemon.log).toContain("invalid_auth");
    expect(daemon.log).not.toMatch(/xox|private words/);
});

test.todo("a reply is not sent twice when the connection drops after Slack has accepted it");
test.todo("messages of other people arrive over RTM");
test.todo("RTM reconnects after a drop and catches up on missed messages");
test.todo("a crashed plugin does not take the daemon down");
