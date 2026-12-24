import { expect, test } from "vitest";

import type { MessageBlock, TextSpan } from "../../protocol/Protocol.ts";
import type { SlackMessage, SlackNode } from "../slack/SlackApi.ts";

import { messageBlocks } from "./MessageBlocks.ts";
import { type MessageContext, mrkdwnSpans } from "./Mrkdwn.ts";

const CONTEXT: MessageContext = {
    userName: (id) => ({ U1: "ada", U2: "grace" })[id] ?? id,
    channelName: (id) => `#name-of-${id}`,
    isMe: (id) => id === "U1",
    canDownload: (url) => url.startsWith("https://files.slack.com/"),
};
const PICTURE = "https://files.slack.com/1.png";

function blocks(message: SlackMessage): MessageBlock[] {
    return messageBlocks(message, CONTEXT);
}

function text(...spans: (TextSpan | string)[]): MessageBlock {
    return { kind: "text", prefix: "", spans: spans.map((span) => (typeof span === "string" ? { text: span } : span)) };
}

function rich(...elements: SlackNode[]): MessageBlock[] {
    return blocks({ blocks: [{ type: "rich_text", elements }] });
}

test.each<[string, (TextSpan | string)[]]>([
    ["plain 1 &lt; 2 &amp;&amp; 3 &gt; 2", ["plain 1 < 2 && 3 > 2"]],
    ["*b* _i_ ~s~", [{ text: "b", bold: true }, " ", { text: "i", italic: true }, " ", { text: "s", strike: true }]],
    [
        "*b _both_*",
        [
            { text: "b ", bold: true },
            { text: "both", bold: true, italic: true },
        ],
    ],
    ["snake_case_name 2*3*4 * a *", ["snake_case_name 2*3*4 * a *"]],
    ["`a *b* &amp; <https://x.y|xyz>`", [{ text: "a *b* & xyz", code: true }]],
    ["`<https://x.y>`", [{ text: "https://x.y", code: true }]],
    [
        "<@U1> <@U2> <@U3|carl>",
        [
            { text: "@ada", mention: "me" },
            " ",
            { text: "@grace", mention: "other" },
            " ",
            { text: "@carl", mention: "other" },
        ],
    ],
    [
        "<#C1|general> <#C2|> <#C3>",
        [
            { text: "#general", mention: "other" },
            " ",
            { text: "#name-of-C2", mention: "other" },
            " ",
            { text: "#name-of-C3", mention: "other" },
        ],
    ],
    ["<!here> <!channel|all>", [{ text: "@here", mention: "me" }, " ", { text: "all", mention: "me" }]],
    [
        "<!subteam^S1|@oncall> <!subteam^S2>",
        [{ text: "@oncall", mention: "other" }, " ", { text: "@группа", mention: "other" }],
    ],
    ["<!date^1^{date}|today><!date^1^{date}>", ["today", ""]],
    ["<https://x.y/?a=1&amp;b=2|a &amp; b>", [{ text: "a & b", url: "https://x.y/?a=1&b=2" }]],
    ["*<https://x.y>*", [{ text: "https://x.y", url: "https://x.y", bold: true }]],
    ["<https://x.y/mailto:a>", [{ text: "https://x.y/mailto:a", url: "https://x.y/mailto:a" }]],
    ["<mailto:a@b.c>", [{ text: "a@b.c", url: "mailto:a@b.c" }]],
    [":tada: :wave::skin-tone-2: :custom: 10:30:45", ["🎉", " ", "👋🏻", " ", ":custom:", " 10", ":30:", "45"]],
])("mrkdwn %s", (source, spans) => {
    expect(blocks({ text: source })).toEqual([text(...spans)]);
});

test("mrkdwn paragraphs: quotes and code apart from the text", () => {
    expect(blocks({ text: "before\n&gt; one\n&gt;two\nafter\n```\nlet a &lt; 1;\n\n  b\n```\nend" })).toEqual([
        text("before"),
        { kind: "bar", color: null, blocks: [text("one\ntwo")] },
        text("after"),
        { kind: "code", text: "let a < 1;\n\n  b" },
        text("end"),
    ]);
    expect(blocks({ text: "a\n>b\nc\nd" })).toEqual([
        text("a"),
        { kind: "bar", color: null, blocks: [text("b")] },
        text("c\nd"),
    ]);
    expect(blocks({ text: "" })).toEqual([]);
    expect(blocks({})).toEqual([]);
    expect(mrkdwnSpans("", CONTEXT)).toEqual([]);
});

test("blocks win over the text, an empty list of them does not", () => {
    const section = { type: "section", text: { type: "mrkdwn", text: "from *blocks*" } };

    expect(blocks({ text: "fallback", blocks: [section] })).toEqual([text("from ", { text: "blocks", bold: true })]);
    expect(blocks({ text: "fallback", blocks: [] })).toEqual([text("fallback")]);
});

test("rich text: every inline element", () => {
    expect(
        rich({
            type: "rich_text_section",
            elements: [
                { type: "text", text: "b", style: { bold: true, italic: false } },
                { type: "text", text: "x", style: { italic: true, strike: true, code: true } },
                { type: "link", url: "https://x.y", text: "docs", style: { bold: true } },
                { type: "link", url: "https://x.y" },
                { type: "emoji", name: "tada" },
                { type: "emoji" },
                { type: "user", user_id: "U1" },
                { type: "usergroup" },
                { type: "channel", channel_id: "C1" },
                { type: "broadcast", range: "here" },
                { type: "date", fallback: "today" },
                { type: "color", value: "#fff" },
                { type: "future" },
                { type: "text", text: "la\nst\n" },
            ],
        }),
    ).toEqual([
        text(
            { text: "b", bold: true },
            { text: "x", italic: true, strike: true, code: true },
            { text: "docs", url: "https://x.y", bold: true },
            { text: "https://x.y", url: "https://x.y" },
            "🎉",
            "::",
            { text: "@ada", mention: "me" },
            { text: "@группа", mention: "other" },
            { text: "#name-of-C1", mention: "other" },
            { text: "@here", mention: "me" },
            "today",
            "#fff",
            "",
            "la\nst",
        ),
    ]);
});

test("rich text: code, quotes and nested lists", () => {
    const item = (label: string): SlackNode => ({
        type: "rich_text_section",
        elements: [{ type: "text", text: label }],
    });

    expect(
        rich(
            {
                type: "rich_text_preformatted",
                elements: [
                    { type: "text", text: "a\n" },
                    { type: "link", url: "https://x" },
                ],
            },
            { type: "rich_text_quote", elements: [{ type: "text", text: "said" }] },
            { type: "rich_text_list", style: "bullet", elements: [item("one"), item("two\n")] },
            { type: "rich_text_list", style: "ordered", indent: 1, offset: 2, elements: [item("three"), item("four")] },
            { type: "rich_text_list", style: "ordered", elements: [item("first")] },
        ),
    ).toEqual([
        { kind: "code", text: "a\nhttps://x" },
        { kind: "bar", color: null, blocks: [text("said")] },
        { kind: "text", prefix: "• ", spans: [{ text: "one" }] },
        { kind: "text", prefix: "• ", spans: [{ text: "two" }] },
        { kind: "text", prefix: "  3. ", spans: [{ text: "three" }] },
        { kind: "text", prefix: "  4. ", spans: [{ text: "four" }] },
        { kind: "text", prefix: "1. ", spans: [{ text: "first" }] },
    ]);
});

test("Block Kit: layout as text, controls as labels", () => {
    const plain = (label: string): SlackNode => ({ type: "plain_text", text: label });

    expect(
        blocks({
            blocks: [
                { type: "header", text: plain("Build :tada:") },
                { type: "divider" },
                {
                    type: "section",
                    text: plain("not *bold*"),
                    fields: [{ type: "mrkdwn", text: "*x*" }],
                    accessory: { type: "button", text: plain("Open"), url: "https://x.y" },
                },
                {
                    type: "context",
                    elements: [{ type: "image", alt_text: "logo" }, { type: "mrkdwn", text: "_ci_" }, plain("now")],
                },
                {
                    type: "actions",
                    elements: [
                        { type: "button", text: plain("Retry") },
                        { type: "static_select", placeholder: plain("Pick") },
                        { type: "datepicker" },
                    ],
                },
                { type: "actions" },
                { type: "rich_text" },
                { type: "section", fields: [{ type: "mrkdwn", text: "`:tada:`" }] },
                { type: "video", title: plain("Demo"), title_url: "https://v" },
                { type: "file" },
                { type: "table" },
                {},
            ],
        }),
    ).toEqual([
        text({ text: "Build 🎉", bold: true }),
        { kind: "divider" },
        text("not *bold*"),
        text({ text: "x", bold: true }),
        text({ text: "[Open]", url: "https://x.y" }),
        text("logo", "  ", { text: "ci", italic: true }, "  ", "now"),
        text("[Retry]", "  ", "[Pick]"),
        text({ text: ":tada:", code: true }),
        text({ text: "▶ Demo", url: "https://v" }),
        text({ text: "[table]", italic: true }),
        text({ text: "[блок]", italic: true }),
    ]);
});

test("Block Kit images: drawn from Slack, a link from elsewhere", () => {
    const foreign = "https://example.com/1.png";

    expect(
        blocks({
            blocks: [
                { type: "image", title: { text: "Graph" }, image_url: PICTURE, image_width: 10, image_height: 20 },
                { type: "image", alt_text: "cat", image_url: foreign },
                { type: "image" },
                {
                    type: "section",
                    text: { type: "mrkdwn", text: "x" },
                    accessory: { type: "image", image_url: PICTURE },
                },
            ],
        }),
    ).toEqual([
        text({ text: "📷 Graph", url: PICTURE }),
        { kind: "image", image: { url: PICTURE, width: 10, height: 20 } },
        text({ text: "📷 cat", url: foreign }),
        text("📷 "),
        text("x"),
        text({ text: "📷 ", url: PICTURE }),
        { kind: "image", image: { url: PICTURE, width: null, height: null } },
    ]);
});

test("an attachment is a card with everything Slack knows about the link", () => {
    expect(
        blocks({
            text: "see",
            attachments: [
                {
                    color: "36A64F",
                    pretext: "New issue",
                    author_name: "octocat",
                    service_name: "GitHub",
                    title: "Crash &amp; burn",
                    title_link: "https://x.y/1",
                    text: "It *crashes*",
                    fields: [{ title: "State", value: "open" }, {}],
                    image_url: PICTURE,
                    image_width: 100,
                    image_height: 50,
                    files: [{ name: "log.txt" }],
                    footer: "bugs",
                },
            ],
        }),
    ).toEqual([
        text("see"),
        text("New issue"),
        {
            kind: "bar",
            color: "#36a64f",
            blocks: [
                text({ text: "octocat", bold: true }),
                text({ text: "Crash & burn", bold: true, url: "https://x.y/1" }),
                text("It ", { text: "crashes", bold: true }),
                text({ text: "State: ", bold: true }, "open"),
                text({ text: ": ", bold: true }),
                text({ text: "📷 картинка", url: PICTURE }),
                { kind: "image", image: { url: PICTURE, width: 100, height: 50 } },
                text("📎 ", "log.txt"),
                text({ text: "bugs", italic: true }),
            ],
        },
    ]);
});

test("a poor attachment: service and title, fallback, nothing at all", () => {
    expect(
        blocks({
            attachments: [
                { service_name: "Wiki", title: "Page", image_url: PICTURE },
                { fallback: "only text", color: "blue" },
                { color: "#123456" },
            ],
        }),
    ).toEqual([
        {
            kind: "bar",
            color: null,
            blocks: [
                text({ text: "Wiki", bold: true }),
                text({ text: "Page", bold: true }),
                text({ text: "📷 картинка", url: PICTURE }),
                { kind: "image", image: { url: PICTURE, width: null, height: null } },
            ],
        },
        { kind: "bar", color: null, blocks: [text("only text")] },
    ]);
});

test.each([
    ["good", "#2eb886"],
    ["warning", "#daa038"],
    ["danger", "#a30200"],
    ["#ABCDEF", "#abcdef"],
    ["12345", null],
    ["x123456", null],
    ["1234567", null],
    [undefined, null],
])("the edge of a card for %s is %s", (color, expected) => {
    expect(blocks({ attachments: [{ text: "x", ...(color === undefined ? {} : { color }) }] })).toMatchObject([
        { color: expected },
    ]);
});

test("files: a link with details, and a preview if Slack made one", () => {
    expect(
        blocks({
            files: [
                { title: "Report", name: "r.pdf", pretty_type: "PDF", size: 2_400_000, permalink: "https://f/1" },
                { title: "", name: "a.txt", size: 100 },
                { size: 48_300, pretty_type: "Zip" },
                { name: "a.png", thumb_360: PICTURE, thumb_360_w: "360", thumb_360_h: 180, thumb_64: "small" },
                { name: "b.png", thumb_720: PICTURE, thumb_360: "https://files.slack.com/2.png" },
                { name: "c.mp4", thumb_video: "https://example.com/c.png" },
                { mode: "tombstone" },
            ],
        }),
    ).toEqual([
        text("📎 ", { text: "Report", url: "https://f/1" }, " (PDF, 2,3 МБ)"),
        text("📎 ", "a.txt", " (100 Б)"),
        text("📎 ", "файл", " (Zip, 47 КБ)"),
        text("📷 ", "a.png"),
        { kind: "image", image: { url: PICTURE, width: 360, height: 180 } },
        text("📷 ", "b.png"),
        { kind: "image", image: { url: PICTURE, width: null, height: null } },
        text("📷 ", "c.mp4"),
        text({ text: "Файл удалён", italic: true }),
    ]);
});

test.each(["thumb_720", "thumb_480", "thumb_360", "thumb_video", "thumb_pdf"])("%s is a preview", (field) => {
    expect(blocks({ files: [{ [field]: PICTURE }] })).toContainEqual({
        kind: "image",
        image: { url: PICTURE, width: null, height: null },
    });
});

test.each([
    [1023, "1023 Б"],
    [1024, "1 КБ"],
    [1024 * 1024, "1,0 МБ"],
])("%i bytes is %s", (size, expected) => {
    expect(blocks({ files: [{ name: "a", size }] })).toEqual([text("📎 ", "a", ` (${expected})`)]);
});
