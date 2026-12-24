import { afterEach, beforeEach, expect, test, vi } from "vitest";

import type { DaemonClient } from "../../client/DaemonClient.ts";
import type { Events } from "../../protocol/Protocol.ts";
import { TestDaemon } from "../../testing/TestDaemon.ts";

const CHANNEL = { channel: "C01", threadTs: null };

let daemon: TestDaemon;
let client: DaemonClient;

beforeEach(async () => {
    daemon = await TestDaemon.start();
    daemon.slack.users.set("U1", "ada").set("U2", "grace");
    client = await daemon.signIn();
});

afterEach(async () => {
    await daemon[Symbol.asyncDispose]();
});

test("a channel shows thread roots with their reply count, not the replies", async () => {
    daemon.slack.messages.push(
        { ts: "1.1", thread_ts: "1.1", user: "U1", text: "root", reply_count: 2 },
        { ts: "1.2", thread_ts: "1.1", user: "U2", text: "reply" },
    );

    expect(await client.call("conversation.open", { target: "C01", thread: false })).toEqual({
        ref: CHANNEL,
        title: "#general",
        messages: [{ ts: "1.1", author: "ada", text: "root", replyCount: 2 }],
    });
});

test("names the author of messages that have no user", async () => {
    daemon.slack.messages.push(
        { ts: "1.1", bot_profile: { name: "CI" }, username: "ci-hook", text: "build" },
        { ts: "1.2", username: "ci-hook", text: "deploy" },
        { ts: "1.3", text: "unsigned" },
    );

    const { messages } = await client.call("conversation.open", { target: "C01", thread: false });

    expect(messages.map(({ author }) => author)).toEqual(["CI", "ci-hook", "бот"]);
});

test("marks attachments, with or without text", async () => {
    daemon.slack.messages.push(
        { ts: "1.1", user: "U1", text: "see", files: [{}] },
        { ts: "1.2", user: "U1", text: "", attachments: [{}] },
        { ts: "1.3", user: "U1", files: [], attachments: [] },
        { user: "U1", text: "no ts" },
    );

    const { messages } = await client.call("conversation.open", { target: "C01", thread: false });

    expect(messages.map(({ ts, text }) => [ts, text])).toEqual([
        ["1.1", "see [вложение]"],
        ["1.2", "[вложение]"],
        ["1.3", ""],
        ["", "no ts"],
    ]);
});

test("asks for each name once until the next login", async () => {
    daemon.slack.add("U2", "<@U1> <@U1>", null);
    daemon.slack.add("U2", "again", null);
    const userName = vi.spyOn(daemon.slack, "userName");

    await client.call("conversation.open", { target: "C01", thread: false });
    await client.call("conversation.open", { target: "C01", thread: false });
    expect(userName.mock.calls.map(([, user]) => user).sort()).toEqual(["U1", "U2"]);

    daemon.slack.users.set("U2", "Grace Hopper");
    await client.call("auth.login", { method: "browser", wait: false, team: null });
    const { messages } = await client.call("conversation.open", { target: "C01", thread: false });

    expect(messages.map(({ author }) => author)).toEqual(["Grace Hopper", "Grace Hopper"]);
});

test("shows the id when the name is not available", async () => {
    daemon.slack.add("U9", "hi <@U8>", null);
    vi.spyOn(daemon.slack, "userName").mockRejectedValue(new Error("user_not_found"));

    const { messages } = await client.call("conversation.open", { target: "C01", thread: false });

    expect(messages).toEqual([{ ts: "1700000000.000100", author: "U9", text: "hi @U8", replyCount: 0 }]);
});

test("a closed conversation gets no more messages, others still do", async () => {
    const root = daemon.slack.add("U1", "root", null);
    const thread = { channel: "C01", threadTs: root.ts ?? "" };
    const link = "https://fake.slack.com/archives/C01/p1700000000000100";
    await client.call("conversation.open", { target: "C01", thread: false });
    await client.call("conversation.open", { target: link, thread: true });
    const received: Events["conversation.message"][] = [];
    client.on("conversation.message", (event) => received.push(event));

    await client.call("conversation.close", { ref: CHANNEL });
    await client.call("conversation.send", { ref: CHANNEL, text: "to channel" });
    await client.call("conversation.send", { ref: thread, text: "to thread" });

    expect(received.map(({ ref, message }) => [ref, message.text])).toEqual([[thread, "to thread"]]);
});

test.each([
    ["C0123ABC", "Для треда нужна ссылка на сообщение"],
    ["#general", "Не понял адрес «#general»: нужна ссылка Slack или id канала"],
])("explains what is wrong with the thread address %s", async (target, message) => {
    await expect(client.call("conversation.open", { target, thread: true })).rejects.toMatchObject({
        code: "bad_target",
        message,
    });
});
