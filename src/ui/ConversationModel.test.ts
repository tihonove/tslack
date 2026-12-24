import { beforeEach, expect, test, vi } from "vitest";

import type { IDaemonClient } from "../client/DaemonClient.ts";
import { type Events, type Message, RpcError } from "../protocol/Protocol.ts";
import { plainText, textMessage } from "../testing/PlainText.ts";

import { ConversationModel } from "./ConversationModel.ts";

const REF = { channel: "C1", threadTs: null };

function message(ts: string, text: string): Message {
    return textMessage(ts, { id: "U1", name: "ada" }, text);
}

let listener: ((event: Events["conversation.message"]) => void) | null;
let calls: [string, unknown][];
let answer: () => unknown;
let model: ConversationModel;

beforeEach(() => {
    listener = null;
    calls = [];
    answer = () => ({ ref: REF, title: "#general", messages: [message("2.0", "two")] });
    const client = {
        call: async (method: string, params: unknown) => {
            calls.push([method, params]);
            return answer();
        },
        on: (_event: string, added: typeof listener) => {
            listener = added;
            return () => (listener = null);
        },
    };
    model = new ConversationModel(client as unknown as IDaemonClient, "C1", false);
});

test("is loading until the first snapshot, then shows it", async () => {
    const states: [boolean, string][] = [];
    model.onChange(() => states.push([model.loading, model.title]));
    expect([model.loading, model.title, model.messages, model.error]).toEqual([true, "", [], null]);

    await model.load();
    await model.load();

    expect(states).toEqual([
        [true, ""],
        [false, "#general"],
        [true, "#general"],
        [false, "#general"],
    ]);
    expect(calls[0]).toEqual(["conversation.open", { target: "C1", thread: false }]);
    expect(model.messages).toEqual([message("2.0", "two")]);
});

test("puts new messages in order and replaces changed ones", async () => {
    await model.load();
    const changed = vi.fn();
    model.onChange(changed);

    listener?.({ ref: REF, message: message("10.0", "ten") });
    listener?.({ ref: REF, message: message("1.0", "one") });
    listener?.({ ref: REF, message: message("2.0", "two, edited") });

    expect(model.messages.map(plainText)).toEqual(["one", "two, edited", "ten"]);
    expect(changed).toHaveBeenCalledTimes(3);
});

test("ignores messages of other conversations and those before the snapshot", async () => {
    const changed = vi.fn();
    listener?.({ ref: REF, message: message("1.0", "early") });
    await model.load();
    model.onChange(changed);
    listener?.({ ref: { channel: "C1", threadTs: "2.0" }, message: message("3.0", "thread") });

    expect(model.messages.map(plainText)).toEqual(["two"]);
    expect(changed).not.toHaveBeenCalled();
});

test("a failed load keeps what was shown; the next good one clears the error", async () => {
    await model.load();
    const good = answer;
    answer = () => {
        throw new RpcError("slack_error", "нет доступа");
    };

    await model.load();
    expect([model.error, model.loading, model.messages.length]).toEqual(["нет доступа", false, 1]);

    answer = good;
    await model.load();
    expect(model.error).toBeNull();
});

test("a program error is not shown as a Slack one", async () => {
    answer = () => {
        throw new TypeError("bug");
    };

    await expect(model.load()).rejects.toThrow("bug");
});

test("send tells whether the message has gone", async () => {
    expect(await model.send("too early")).toBe(false);
    expect(calls).toEqual([]);
    await model.load();
    const changed = vi.fn();
    model.onChange(changed);

    expect(await model.send("hi")).toBe(true);
    answer = () => {
        throw new RpcError("slack_unreachable", "Slack недоступен");
    };
    expect(await model.send("hi")).toBe(false);

    expect(calls[1]).toEqual(["conversation.send", { ref: REF, text: "hi" }]);
    expect(model.error).toBe("Slack недоступен");
    expect(changed).toHaveBeenCalledTimes(2);
});

test("dispose unsubscribes and closes the conversation, if it was opened", async () => {
    model.dispose();
    expect(listener).toBeNull();
    expect(calls).toEqual([]);

    await model.load();
    answer = () => {
        throw new RpcError("disconnected", "демона уже нет");
    };
    model.dispose();

    expect(calls.at(-1)).toEqual(["conversation.close", { ref: REF }]);
});
