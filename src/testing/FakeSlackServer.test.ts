import { once } from "node:events";

import { afterEach, beforeEach, expect, test } from "vitest";
import { WebSocket } from "ws";

import { FakeSlackServer } from "./FakeSlackServer.ts";

let slack: FakeSlackServer;

beforeEach(async () => {
    slack = await FakeSlackServer.start();
});

afterEach(async () => {
    await slack[Symbol.asyncDispose]();
});

async function call(method: string, headers: Record<string, string>): Promise<{ ok: boolean; url?: string }> {
    const response = await fetch(`${slack.apiUrl}${method}`, { method: "POST", headers });
    return (await response.json()) as { ok: boolean; url?: string };
}

/** Соединение RTM и всё, что в него пришло. */
async function connectRtm(): Promise<{ socket: WebSocket; next: () => Promise<unknown> }> {
    const { url } = await call("rtm.connect", { authorization: "Bearer xoxp-fake-ada" });
    const socket = new WebSocket(url ?? "");
    const queue: unknown[] = [];
    socket.on("message", (data: Buffer) => {
        queue.push(JSON.parse(data.toString()));
        socket.emit("queued");
    });
    return {
        socket,
        next: async () => {
            if (queue.length === 0) await once(socket, "queued");
            return queue.shift();
        },
    };
}

test("a browser token works only together with its cookie", async () => {
    const authorization = "Bearer xoxc-fake-ada";

    expect(await call("auth.test", { authorization, cookie: "b=1; d=xoxd-fake-ada" })).toMatchObject({ user: "ada" });
    expect(await call("auth.test", { authorization })).toEqual({ ok: false, error: "invalid_auth" });
    expect(await call("auth.test", { authorization, cookie: "d=other" })).toEqual({ ok: false, error: "invalid_auth" });
    expect(await call("auth.test", { authorization: "Bearer xoxp-unknown" })).toEqual({
        ok: false,
        error: "invalid_auth",
    });
    expect(await call("auth.test", {})).toEqual({ ok: false, error: "not_authed" });
});

test("the web client page signs the browser in", async () => {
    const response = await fetch(slack.webUrl);

    expect(response.headers.get("set-cookie")).toBe("d=xoxd-fake-ada; HttpOnly; Path=/");
    expect(await response.text()).toContain('localStorage.setItem("localConfig_v2"');
});

test("RTM greets, answers pings and delivers new messages until the connection drops", async () => {
    const { socket, next } = await connectRtm();

    expect(await next()).toEqual({ type: "hello" });
    socket.send('{"id":7,"type":"ping"}');
    expect(await next()).toEqual({ type: "pong", reply_to: 7 });
    socket.send('{"id":8,"type":"typing"}');
    const ts = await slack.post("grace", "hi");
    expect(await next()).toMatchObject({ type: "message", channel: slack.general, text: "hi", ts });

    slack.dropSockets();
    await once(socket, "close");
});

test("an RTM address works once", async () => {
    const { url } = await call("rtm.connect", { authorization: "Bearer xoxp-fake-ada" });
    const first = new WebSocket(url ?? "");
    await once(first, "open");

    const second = new WebSocket(url ?? "");

    await expect(once(second, "open")).rejects.toThrow();
});

test("a planned fault hits the given method the given number of times", async () => {
    const headers = { authorization: "Bearer xoxp-fake-ada" };
    slack.fail({ kind: "error", error: "fatal_error" }, "auth.test", 2);

    expect(await call("conversations.list", headers)).toMatchObject({ ok: true });
    expect(await call("auth.test", headers)).toEqual({ ok: false, error: "fatal_error" });
    expect(await call("auth.test", headers)).toEqual({ ok: false, error: "fatal_error" });
    expect(await call("auth.test", headers)).toMatchObject({ ok: true });
});

test("a dropped request may still have been executed", async () => {
    const headers = { authorization: "Bearer xoxp-fake-ada", "content-type": "application/json" };
    const post = (text: string): Promise<Response> =>
        fetch(`${slack.apiUrl}chat.postMessage`, {
            method: "POST",
            headers,
            body: JSON.stringify({ channel: slack.general, text }),
        });
    slack.fail({ kind: "drop", delivered: false });
    slack.fail({ kind: "drop", delivered: true });

    await expect(post("lost")).rejects.toThrow();
    await expect(post("delivered")).rejects.toThrow();

    const history = await slack.call("ada", "conversations.history", { channel: slack.general });
    expect((history["messages"] as { text: string }[]).map(({ text }) => text)).toEqual(["delivered"]);
});

test("links point at the channel or at a message in it", () => {
    expect(slack.link()).toBe(`https://fake.slack.com/archives/${slack.general}`);
    expect(slack.link("1700000000.000100")).toBe(`https://fake.slack.com/archives/${slack.general}/p1700000000000100`);
});

test("preparing data with a bad request fails loudly", async () => {
    await expect(slack.call("ada", "conversations.info", { channel: "C404" })).rejects.toThrow(
        'conversations.info: {"ok":false,"error":"channel_not_found"}',
    );
});

test("serves images to those who are signed in, others get the page", async () => {
    slack.images.set("a.png", Buffer.from("content"));
    const authorization = "Bearer xoxp-fake-ada";

    const found = await fetch(slack.imageUrl("a.png"), { headers: { authorization } });
    const missing = await fetch(slack.imageUrl("b.png"), { headers: { authorization } });
    const stranger = await fetch(slack.imageUrl("a.png"));

    expect([found.headers.get("content-type"), await found.text()]).toEqual(["image/png", "content"]);
    expect(missing.status).toBe(404);
    expect(stranger.headers.get("content-type")).toBe("text/html");
});

test("adds to messages and users what the emulator does not keep", async () => {
    const ts = await slack.post("ada", "hi");
    const other = await slack.post("ada", "plain");
    slack.extras.set(ts, { edited: {} });
    slack.avatars.set("ada", "https://a/1");
    const headers = { authorization: "Bearer xoxp-fake-ada", "content-type": "application/json" };
    const ask = async (method: string, body: object): Promise<unknown> =>
        (await fetch(`${slack.apiUrl}${method}`, { method: "POST", headers, body: JSON.stringify(body) })).json();
    const { user_id: user } = await slack.call("ada", "auth.test", {});
    const { user_id: grace } = await slack.call("grace", "auth.test", {});

    expect(await ask("conversations.history", { channel: slack.general })).toMatchObject({
        messages: [{ ts: other }, { ts, text: "hi", edited: {} }],
    });
    expect(await ask("users.info", { user })).toMatchObject({ user: { profile: { image_72: "https://a/1" } } });
    expect(await ask("users.info", { user: grace })).not.toMatchObject({
        user: { profile: { image_72: "https://a/1" } },
    });
});
