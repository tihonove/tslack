import { afterEach, beforeEach, expect, test, vi } from "vitest";

import { FakeSlackServer, type SlackFault } from "../../testing/FakeSlackServer.ts";
import { ShortWaits } from "../../testing/ShortWaits.ts";
import { TestClock } from "../../testing/TestClock.ts";
import { TestTerminal } from "../../testing/TestTerminal.ts";
import { Log } from "../Log.ts";

import { type SlackCredentials, SlackWebApi } from "./SlackApi.ts";

const BROWSER: SlackCredentials = { token: "xoxc-fake-ada", cookie: "xoxd-fake-ada", userAgent: "TestBrowser/1.0" };
const APP: SlackCredentials = { token: "xoxp-fake-ada", cookie: null, userAgent: null };

let slack: FakeSlackServer;
let terminal: TestTerminal;
let api: SlackWebApi;

beforeEach(async () => {
    slack = await FakeSlackServer.start();
    terminal = new TestTerminal({ tty: false });
    const clock = new TestClock();
    api = new SlackWebApi(
        { slackApiUrl: slack.apiUrl, emulatorToken: null, slackWebUrl: "" },
        new Log(terminal, clock),
        clock,
    );
});

afterEach(async () => {
    await slack[Symbol.asyncDispose]();
});

function log(): string[] {
    return terminal.errors.replace(/^\S+ /gm, "").trimEnd().split("\n");
}

test("a browser session is sent with its cookie and user agent", async () => {
    expect(await api.authTest(BROWSER)).toEqual({ team: "Fake Workspace", user: "ada" });

    expect(slack.requests).toEqual([
        { method: "auth.test", token: "xoxc-fake-ada", cookie: "xoxd-fake-ada", userAgent: "TestBrowser/1.0" },
    ]);
    expect(log()).toEqual(["slack auth.test ok 0ms"]);
});

test("an application token goes without a cookie, under the library's own user agent", async () => {
    await api.authTest(APP);

    expect(slack.requests).toEqual([
        {
            method: "auth.test",
            token: "xoxp-fake-ada",
            cookie: null,
            userAgent: expect.stringContaining("slack") as string,
        },
    ]);
});

test("a new login with the same token uses the new cookie", async () => {
    await expect(api.authTest({ ...BROWSER, cookie: "xoxd-stale" })).rejects.toMatchObject({ code: "auth_expired" });

    expect(await api.authTest(BROWSER)).toEqual({ team: "Fake Workspace", user: "ada" });
});

test("reads a channel and a thread from old to new", async () => {
    const root = await slack.post("ada", "first");
    const reply = await slack.post("grace", "in thread", root);
    const last = await slack.post("grace", "second");

    const history = await api.history(BROWSER, slack.general);
    const replies = await api.replies(BROWSER, slack.general, root);

    expect(history.map(({ ts, text }) => [ts, text])).toEqual([
        [root, "first"],
        [last, "second"],
    ]);
    expect(replies.map(({ ts, text }) => [ts, text])).toEqual([
        [root, "first"],
        [reply, "in thread"],
    ]);
    expect(log()).toEqual(["slack conversations.history ok 0ms", "slack conversations.replies ok 0ms"]);
});

test("asks for a hundred messages at most", async () => {
    for (let index = 0; index < 101; index++) await slack.post("ada", `message ${index}`);

    const history = await api.history(BROWSER, slack.general);

    expect([history.length, history[0]?.text, history.at(-1)?.text]).toEqual([100, "message 1", "message 100"]);
});

test("posts to the channel and to a thread", async () => {
    const root = await api.post(BROWSER, slack.general, null, "root");
    const reply = await api.post(BROWSER, slack.general, root.ts ?? "", "reply");

    expect(root.text).toBe("root");
    expect(log()).toEqual(["slack chat.postMessage ok 0ms", "slack chat.postMessage ok 0ms"]);
    expect((await api.history(APP, slack.general)).map(({ ts }) => ts)).toEqual([root.ts]);
    expect((await api.replies(APP, slack.general, root.ts ?? "")).map(({ ts }) => ts)).toEqual([root.ts, reply.ts]);
});

test("names channels with # and people with @", async () => {
    const grace = ((await slack.call("grace", "auth.test", {})) as { user_id?: string }).user_id ?? "";
    const direct = (await slack.call("ada", "conversations.open", { users: grace }))["channel"] as { id: string };

    expect(await api.channelName(BROWSER, slack.general)).toBe("#general");
    expect(await api.channelName(BROWSER, direct.id)).toBe("@grace");
    expect(await api.userName(BROWSER, grace)).toBe("grace");
    expect(log().at(-1)).toBe("slack users.info ok 0ms");
});

test.each(["invalid_auth", "not_authed", "token_revoked", "token_expired", "account_inactive"])(
    "%s means the session is over",
    async (error) => {
        slack.fail({ kind: "error", error });

        await expect(api.authTest(BROWSER)).rejects.toMatchObject({
            code: "auth_expired",
            message: "Сессия Slack недействительна. Выполни tslack login",
        });

        expect(log()).toEqual([`slack auth.test failed 0ms: ${error}`]);
    },
);

test("another Slack error is reported by its code", async () => {
    await expect(api.history(BROWSER, "C404")).rejects.toMatchObject({
        code: "slack_error",
        message: "Slack ответил на conversations.history ошибкой channel_not_found",
    });
});

test("a method closed by Enterprise is an ordinary error, the session stays", async () => {
    slack.restrictedMethods.add("conversations.info");

    await expect(api.channelName(BROWSER, slack.general)).rejects.toMatchObject({
        code: "slack_error",
        message: "Slack ответил на conversations.info ошибкой enterprise_is_restricted",
    });
});

test("copes with answers where Slack left fields out", async () => {
    const answer = (body: object): void => {
        slack.fail({ kind: "answer", body: { ok: true, ...body } });
    };

    answer({});
    expect(await api.authTest(APP)).toEqual({ team: "", user: "" });
    answer({});
    expect(await api.history(APP, "C1")).toEqual([]);
    answer({});
    expect(await api.replies(APP, "C1", "1.1")).toEqual([]);
    answer({ message: { text: "hi" } });
    expect(await api.post(APP, "C1", null, "hi")).toEqual({ text: "hi", ts: "" });
    answer({});
    expect(await api.channelName(APP, "C1")).toBe("#C1");
    answer({ channel: { is_im: true } });
    expect(await api.channelName(APP, "D1")).toBe("#D1");
});

test.each([
    { profile: { display_name: "ada", real_name: "Ada Lovelace" }, name: "alovelace", shown: "ada" },
    { profile: { display_name: "", real_name: "Ada Lovelace" }, name: "alovelace", shown: "Ada Lovelace" },
    { profile: { display_name: "", real_name: "" }, name: "alovelace", shown: "alovelace" },
    { profile: undefined, name: undefined, shown: "U1" },
])("shows a user as $shown", async ({ profile, name, shown }) => {
    slack.fail({ kind: "answer", body: { ok: true, user: { profile, name } } });

    expect(await api.userName(APP, "U1")).toBe(shown);
});

test("a user Slack said nothing about is shown by id", async () => {
    slack.fail({ kind: "answer", body: { ok: true } });

    expect(await api.userName(APP, "U1")).toBe("U1");
});

test("a rate limit holds back the other requests too", async () => {
    using held = new ShortWaits({ hold: true });
    slack.fail({ kind: "rateLimit", retryAfter: 30 }, "auth.test");
    const limited = api.authTest(BROWSER);
    await vi.waitFor(() => expect(held.waits).toEqual([30_000]));

    const other = api.channelName(BROWSER, slack.general);
    await fetch(`${slack.apiUrl}probe`, { method: "POST" });
    expect(slack.requests.map(({ method }) => method)).toEqual(["auth.test", "probe"]);
    held.release();

    expect(await other).toBe("#general");
    await vi.waitFor(() => expect(held.waits.length).toBeGreaterThan(1));
    held.release();
    expect(await limited).toEqual({ team: "Fake Workspace", user: "ada" });
});

test("a rate limit without a deadline is a failure at once", async () => {
    slack.fail({ kind: "rateLimit", retryAfter: null });

    await expect(api.authTest(BROWSER)).rejects.toMatchObject({
        code: "slack_unreachable",
        message: "Slack недоступен (unknown)",
    });

    expect(log()).toEqual(["slack auth.test failed 0ms: unknown"]);
});

test("waits as long as the rate limit asks and then repeats the request", async () => {
    using short = new ShortWaits();
    slack.fail({ kind: "rateLimit", retryAfter: 30 });

    expect(await api.authTest(BROWSER)).toEqual({ team: "Fake Workspace", user: "ada" });

    expect(short.waits[0]).toBe(30_000);
    expect(slack.requests).toHaveLength(2);
});

test.each<{ name: string; fault: SlackFault }>([
    { name: "rate limits", fault: { kind: "rateLimit", retryAfter: 30 } },
    { name: "dropped connections", fault: { kind: "drop", delivered: false } },
])("gives up after three $name in a row", async ({ fault }) => {
    using short = new ShortWaits();
    slack.fail(fault, null, 3);

    await expect(api.authTest(BROWSER)).rejects.toMatchObject({
        code: "slack_unreachable",
        message: "Slack недоступен (slack_webapi_request_error)",
    });

    expect(slack.requests).toHaveLength(3);
    expect(short.waits.length).toBeGreaterThan(1);
    expect(log()).toEqual(["slack auth.test failed 0ms: slack_webapi_request_error"]);
    expect(await api.authTest(BROWSER)).toEqual({ team: "Fake Workspace", user: "ada" });
});
