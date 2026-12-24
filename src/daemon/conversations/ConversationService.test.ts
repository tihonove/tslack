import { afterEach, beforeEach, expect, test, vi } from "vitest";

import type { DaemonClient } from "../../client/DaemonClient.ts";
import type { Events } from "../../protocol/Protocol.ts";
import { plainText, textMessage } from "../../testing/PlainText.ts";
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
        messages: [{ ...textMessage("1.1", { id: "U1", name: "ada" }, "root"), replyCount: 2 }],
    });
});

test("names the author of messages that have no user", async () => {
    daemon.slack.messages.push(
        { ts: "1.1", bot_id: "B1", bot_profile: { name: "CI", icons: { image_72: "https://a/ci" } }, text: "build" },
        { ts: "1.2", bot_id: "B1", bot_profile: { name: "CI" }, username: "ci-hook", text: "deploy" },
        { ts: "1.3", text: "unsigned" },
        { ts: "1.4", user: "U1", subtype: "bot_message", username: "hook", text: "from a hook" },
    );

    const { messages } = await client.call("conversation.open", { target: "C01", thread: false });

    expect(messages.map(({ author }) => author)).toEqual([
        { id: "B1:CI", name: "CI", avatar: "https://a/ci" },
        { id: "B1:ci-hook", name: "ci-hook", avatar: null },
        { id: ":бот", name: "бот", avatar: null },
        { id: ":hook", name: "hook", avatar: null },
    ]);
});

test("tells what happened to a message: edited, reactions, the author's picture", async () => {
    daemon.slack.avatars.set("U2", "https://a/grace");
    daemon.slack.messages.push({
        user: "U2",
        text: "",
        edited: {},
        reactions: [
            { name: "+1", count: 2, users: ["U2", "U1"] },
            { name: "party-parrot", count: 1, users: ["U2"] },
            {},
        ],
    });

    const { messages } = await client.call("conversation.open", { target: "C01", thread: false });

    expect(messages).toEqual([
        {
            ts: "",
            kind: "message",
            author: { id: "U2", name: "grace", avatar: "https://a/grace" },
            blocks: [],
            edited: true,
            reactions: [
                { name: "+1", emoji: "👍", count: 2, mine: true },
                { name: "party-parrot", emoji: ":party-parrot:", count: 1, mine: false },
                { name: "", emoji: "::", count: 0, mine: false },
            ],
            replyCount: 0,
        },
    ]);
});

test.each([
    ["channel_join", "system"],
    ["group_topic", "system"],
    ["pinned_item", "system"],
    ["bot_add", "system"],
    ["bot_message", "message"],
    ["thread_broadcast", "message"],
    ["my_pinned_item", "message"],
    ["pinned_item_2", "message"],
    ["my_channel_join", "message"],
])("%s is a %s event", async (subtype, kind) => {
    daemon.slack.messages.push({ ts: "1.1", user: "U1", text: "x", subtype });

    expect(await client.call("conversation.open", { target: "C01", thread: false })).toMatchObject({
        messages: [{ kind }],
    });
});

test("only pictures the daemon can download are pictures", async () => {
    daemon.slack.images.set("https://files.slack.com/1", Buffer.alloc(0));
    daemon.slack.messages.push({
        ts: "1.1",
        user: "U1",
        files: [
            { name: "a", thumb_360: "https://files.slack.com/1" },
            { name: "b", thumb_360: "https://example.com/1" },
        ],
    });

    const { messages } = await client.call("conversation.open", { target: "C01", thread: false });

    expect(messages.map(plainText)).toEqual(["📷 a\n[image]\n📷 b"]);
});

test("knows who I am after a failure to ask", async () => {
    daemon.slack.add("U2", "<@U1> <#C5>", null);
    const authTest = vi.spyOn(daemon.slack, "authTest").mockRejectedValueOnce(new Error("later"));
    const mentions = async (): Promise<unknown[]> => {
        const { messages } = await client.call("conversation.open", { target: "C01", thread: false });
        return messages.flatMap(({ blocks }) =>
            blocks.flatMap((block) => (block.kind === "text" ? block.spans.map(({ mention }) => mention) : [])),
        );
    };

    expect(await mentions()).toEqual(["other", undefined, "other"]);
    expect(await mentions()).toEqual(["me", undefined, "other"]);
    expect(await mentions()).toEqual(["me", undefined, "other"]);
    expect(authTest).toHaveBeenCalledTimes(2);
});

test("asks for each name once until the next login", async () => {
    daemon.slack.add("U2", "<@U1> <@U1>", null);
    daemon.slack.add("U2", "again", null);
    const userName = vi.spyOn(daemon.slack, "user");

    await client.call("conversation.open", { target: "C01", thread: false });
    await client.call("conversation.open", { target: "C01", thread: false });
    expect(userName.mock.calls.map(([, user]) => user).sort()).toEqual(["U1", "U2"]);

    daemon.slack.users.set("U2", "Grace Hopper");
    await client.call("auth.login", { method: "browser", wait: false, team: null });
    const { messages } = await client.call("conversation.open", { target: "C01", thread: false });

    expect(messages.map(({ author }) => author.name)).toEqual(["Grace Hopper", "Grace Hopper"]);
});

test("shows the id when the name is not available", async () => {
    daemon.slack.add("U9", "hi <@U8> in <#C7>", null);
    vi.spyOn(daemon.slack, "user").mockRejectedValue(new Error("user_not_found"));
    vi.spyOn(daemon.slack, "channelName")
        .mockRejectedValue(new Error("channel_not_found"))
        .mockResolvedValueOnce("#general");

    const { messages } = await client.call("conversation.open", { target: "C01", thread: false });

    expect(messages.map((message) => [message.author, plainText(message)])).toEqual([
        [{ id: "U9", name: "U9", avatar: null }, "hi @U8 in #C7"],
    ]);
});

test("asks for each channel name once until the next login", async () => {
    daemon.slack.add("U1", "<#C7> <#C7>", null);
    const channelName = vi.spyOn(daemon.slack, "channelName");
    const open = async (): Promise<void> => {
        await client.call("conversation.open", { target: "C01", thread: false });
    };

    await open();
    await open();
    // Два раза – название самой ленты.
    expect(channelName).toHaveBeenCalledTimes(3);
    await client.call("auth.login", { method: "browser", wait: false, team: null });
    await open();
    expect(channelName).toHaveBeenCalledTimes(5);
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

    expect(received.map(({ ref, message }) => [ref, plainText(message)])).toEqual([[thread, "to thread"]]);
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

test("a reaction is put and taken back; the channel and the thread of the message learn about it", async () => {
    const root = daemon.slack.add("U2", "root", null).ts ?? "";
    daemon.slack.messages[0] = { ...daemon.slack.messages[0], reactions: [{ name: "+1", count: 1, users: ["U2"] }] };
    const reply = daemon.slack.add("U2", "reply", root).ts ?? "";
    const events: Events["conversation.reactions"][] = [];
    client.on("conversation.reactions", (event) => events.push(event));
    await client.call("conversation.open", { target: "C01", thread: false });
    const inThread = { channel: "C01", threadTs: root };
    await client.call("conversation.open", {
        target: `https://fake.slack.com/archives/C01/p${root.replace(".", "")}`,
        thread: true,
    });

    expect(await client.call("conversation.react", { ref: CHANNEL, ts: root, name: "+1", on: true })).toBeNull();
    await vi.waitFor(() => expect(events).toHaveLength(2));
    const both = [{ name: "+1", emoji: "👍", count: 2, mine: true }];
    expect(events).toEqual([
        { ref: CHANNEL, ts: root, reactions: both },
        { ref: inThread, ts: root, reactions: both },
    ]);

    await client.call("conversation.react", { ref: inThread, ts: root, name: "+1", on: false });
    await client.call("conversation.react", { ref: inThread, ts: reply, name: "tada", on: true });
    await vi.waitFor(() => expect(events).toHaveLength(6));
    expect(events[3]).toEqual({
        ref: inThread,
        ts: root,
        reactions: [{ name: "+1", emoji: "👍", count: 1, mine: false }],
    });
    expect(events[5]).toEqual({
        ref: inThread,
        ts: reply,
        reactions: [{ name: "tada", emoji: "🎉", count: 1, mine: true }],
    });
});
