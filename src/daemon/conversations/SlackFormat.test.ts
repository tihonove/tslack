import { expect, test } from "vitest";

import { parseTarget } from "./SlackFormat.ts";

test.each([
    ["C0123ABC", false, { channel: "C0123ABC", threadTs: null }],
    ["https://team.slack.com/archives/C0123ABC", false, { channel: "C0123ABC", threadTs: null }],
    ["https://team.slack.com/archives/C0123ABC/p1700000000000100", false, { channel: "C0123ABC", threadTs: null }],
    [
        "https://team.slack.com/archives/C0123ABC/p1700000000000100",
        true,
        { channel: "C0123ABC", threadTs: "1700000000.000100" },
    ],
    [
        "https://team.slack.com/archives/C0123ABC/p1700000009000200?thread_ts=1700000000.000100&cid=C0123ABC",
        true,
        { channel: "C0123ABC", threadTs: "1700000000.000100" },
    ],
    [
        "https://app.slack.com/client/T01/C0123ABC/thread/C0123ABC-1700000000.000100",
        true,
        { channel: "C0123ABC", threadTs: "1700000000.000100" },
    ],
])("parseTarget(%s, thread=%s)", (target, thread, expected) => {
    expect(parseTarget(target, thread)).toEqual(expected);
});

test.each([
    ["#general", false],
    ["https://example.com/somewhere", false],
    ["https://example.com/files/C0123ABC", false],
    ["C0123ABC", true],
    ["https://team.slack.com/archives", false],
    ["https://app.slack.com/client/T01", false],
    ["xC0123ABC", false],
    ["C0123ABCx", false],
    ["https://team.slack.com/archives/C0123ABC/p123", true],
    ["https://team.slack.com/archives/C0123ABC/xp1700000000000100", true],
    ["https://team.slack.com/archives/C0123ABC/p1700000000000100x", true],
    ["https://app.slack.com/client/T01/C0123ABC/thread", true],
    ["https://app.slack.com/client/T01/C0123ABC/canvas/C0123ABC-1700000000.000100", true],
    ["https://team.slack.com/archives/C0123ABC", true],
])("parseTarget(%s, thread=%s) rejects the target", (target, thread) => {
    expect(() => parseTarget(target, thread)).toThrow(expect.objectContaining({ code: "bad_target" }));
});
