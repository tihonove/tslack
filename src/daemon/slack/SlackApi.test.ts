import { afterEach, beforeEach, expect, test, vi } from "vitest";

import { FakeSlackServer, type SlackFault } from "../../testing/FakeSlackServer.ts";
import { ShortWaits } from "../../testing/ShortWaits.ts";
import { TestClock } from "../../testing/TestClock.ts";
import { TestTerminal } from "../../testing/TestTerminal.ts";
import { Log } from "../Log.ts";

import { type SlackCredentials, SlackWebApi } from "./SlackApi.ts";

const BROWSER: SlackCredentials = {
    token: "xoxc-fake-ada",
    cookie: "xoxd-fake-ada",
    userAgent: "TestBrowser/1.0",
};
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
    vi.restoreAllMocks();
    await slack[Symbol.asyncDispose]();
});

async function adaId(): Promise<string> {
    return String((await slack.call("ada", "auth.test", {}))["user_id"]);
}

function log(): string[] {
    return terminal.errors.replace(/^\S+ /gm, "").trimEnd().split("\n");
}

test("a browser session is sent with its cookie and user agent", async () => {
    expect(await api.authTest(BROWSER)).toEqual({ team: "Fake Workspace", user: "ada", userId: await adaId() });

    expect(slack.requests).toEqual([
        {
            method: "auth.test",
            token: "xoxc-fake-ada",
            cookie: "xoxd-fake-ada",
            userAgent: "TestBrowser/1.0",
            body: "",
        },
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
            body: "",
        },
    ]);
});

test("a new login with the same token uses the new cookie", async () => {
    await expect(api.authTest({ ...BROWSER, cookie: "xoxd-stale" })).rejects.toMatchObject({ code: "auth_expired" });

    expect(await api.authTest(BROWSER)).toEqual({ team: "Fake Workspace", user: "ada", userId: await adaId() });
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
    expect(await api.user(BROWSER, grace)).toMatchObject({ name: "grace" });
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
    expect(await api.authTest(APP)).toEqual({ team: "", user: "", userId: "" });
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

    expect(await api.user(APP, "U1")).toEqual({ name: shown, avatar: null });
});

test("a user Slack said nothing about is shown by id", async () => {
    slack.fail({ kind: "answer", body: { ok: true } });

    expect(await api.user(APP, "U1")).toEqual({ name: "U1", avatar: null });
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
    expect(await limited).toEqual({ team: "Fake Workspace", user: "ada", userId: await adaId() });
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

    expect(await api.authTest(BROWSER)).toEqual({ team: "Fake Workspace", user: "ada", userId: await adaId() });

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
    expect(await api.authTest(BROWSER)).toEqual({ team: "Fake Workspace", user: "ada", userId: await adaId() });
});

test("a user has a picture", async () => {
    slack.fail({ kind: "answer", body: { ok: true, user: { name: "ada", profile: { image_72: "https://a/1" } } } });

    expect(await api.user(APP, "U1")).toEqual({ name: "ada", avatar: "https://a/1" });
});

test.each([
    ["https://files.slack.com/files-pri/T1-F1/a.png", true],
    ["https://slack.com/a.png", true],
    ["https://avatars.slack-edge.com/a.png", true],
    ["https://secure.gravatar.com/avatar/1.jpg", true],
    ["http://files.slack.com/a.png", false],
    ["https://evilslack.com/a.png", false],
    ["https://slack.com.evil.example/a.png", false],
    ["http://169.254.169.254/latest", false],
    ["not a url", false],
])("may download %s: %s", (url, expected) => {
    expect(api.canDownload(url)).toBe(expected);
});

test("downloads an image with the session", async () => {
    slack.images.set("a.png", Buffer.from("content"));

    expect(api.canDownload(slack.imageUrl("a.png"))).toBe(true);
    expect((await api.download(BROWSER, slack.imageUrl("a.png"))).toString()).toBe("content");
    expect(log()).toEqual(["slack image ok 0ms"]);
});

test.each([
    [BROWSER, "missing.png", "http 404"],
    [{ ...BROWSER, cookie: "xoxd-stale" }, "a.png", "not an image"],
])("says why there is no image: $2", async (credentials, name, reason) => {
    slack.images.set("a.png", Buffer.from("content"));

    await expect(api.download(credentials, slack.imageUrl(name))).rejects.toMatchObject({
        code: "image_failed",
        message: `Картинка не загрузилась (${reason})`,
    });
    expect(log()).toEqual([`slack image failed 0ms: ${reason}`]);
});

test("the session goes to Slack itself, not to the storage of avatars; a huge image is refused", async () => {
    const requests: [string, unknown][] = [];
    vi.spyOn(globalThis, "fetch").mockImplementation(async (input, init) => {
        const url = input as string;
        requests.push([url, init?.headers]);
        if (url.includes("broken")) throw new Error("connect failed with Bearer xoxc");
        return new Response("x", { headers: { "content-type": "image/png", "content-length": "20971521" } });
    });

    const own = "https://files.slack.com/1.png";
    const avatar = "https://avatars.slack-edge.com/1.png";
    await expect(api.download(BROWSER, own)).rejects.toThrow("too big");
    await expect(api.download(BROWSER, avatar)).rejects.toThrow("too big");
    await expect(api.download(BROWSER, `${own}?broken`)).rejects.toThrow("unreachable");
    await expect(api.download(BROWSER, "https://example.com/1.png")).rejects.toMatchObject({
        code: "image_failed",
        message: "Картинка лежит не в Slack",
    });

    const session = {
        Authorization: "Bearer xoxc-fake-ada",
        Cookie: "d=xoxd-fake-ada",
        "User-Agent": "TestBrowser/1.0",
    };
    expect(requests).toEqual([
        [own, session],
        [avatar, {}],
        [`${own}?broken`, session],
    ]);
    expect(log().join()).not.toContain("xox");
});

test("twenty megabytes are still fine; answers without a type or a body are refused", async () => {
    const answers = [
        new Response("x", { headers: { "content-type": "image/png", "content-length": "20971520" } }),
        new Response(null),
        new Response(null, { status: 500 }),
    ];
    vi.spyOn(globalThis, "fetch").mockImplementation(async () => answers.shift() ?? Response.error());
    const url = "https://files.slack.com/1.png";

    expect((await api.download(BROWSER, url)).toString()).toBe("x");
    await expect(api.download(BROWSER, url)).rejects.toThrow("not an image");
    await expect(api.download(BROWSER, url)).rejects.toThrow("http 500");
});

test("puts and removes a reaction; what is already so is not an error", async () => {
    const ts = await slack.post("grace", "ship it?");
    const reactions = async (): Promise<unknown[]> =>
        (await api.reactions(BROWSER, slack.general, ts)).map(({ name, count }) => [name, count]);

    await api.react(BROWSER, slack.general, ts, "tada", true);
    await api.react(BROWSER, slack.general, ts, "tada", true);
    expect(await reactions()).toEqual([["tada", 1]]);
    await api.react(BROWSER, slack.general, ts, "tada", false);
    await api.react(BROWSER, slack.general, ts, "tada", false);
    expect(await reactions()).toEqual([]);

    expect(log()).toEqual([
        "slack reactions.add ok 0ms",
        "slack reactions.add ok 0ms",
        "slack reactions.get ok 0ms",
        "slack reactions.remove ok 0ms",
        "slack reactions.remove ok 0ms",
        "slack reactions.get ok 0ms",
    ]);
});

test("a reaction Slack refuses is an error", async () => {
    await expect(api.react(BROWSER, slack.general, "1.1", "tada", true)).rejects.toMatchObject({
        code: "slack_error",
        message: "Slack ответил на reactions.add ошибкой message_not_found",
    });
    slack.revoke("xoxc-fake-ada");
    await expect(api.react(BROWSER, slack.general, "1.1", "tada", true)).rejects.toMatchObject({
        code: "auth_expired",
    });
});

test("asks for everyone who reacted, not for the first of them", async () => {
    await api.reactions(BROWSER, slack.general, await slack.post("ada", "x"));

    expect(slack.requests.at(-1)?.body).toContain("full=true");
});

test("knows the emoji of the workspace", async () => {
    slack.emoji.push("shipit", "party-parrot");

    expect(await api.customEmoji(BROWSER)).toEqual(["shipit", "party-parrot"]);
    slack.fail({ kind: "answer", body: { ok: true } });
    expect(await api.customEmoji(BROWSER)).toEqual([]);
    slack.fail({ kind: "answer", body: { ok: true } });
    expect(await api.reactions(BROWSER, slack.general, "1.1")).toEqual([]);
    expect(log()[0]).toBe("slack emoji.list ok 0ms");
});
