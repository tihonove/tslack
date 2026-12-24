import { Size } from "@tuidom/core/common/geometryPromitives";
import { StyleFlags } from "@tuidom/core/common/styleFlags";
import { TuiApplication } from "@tuidom/core/dom/tuiApplication";
import { RenderContext } from "@tuidom/core/dom/tuiElement";
import { BodyElement } from "@tuidom/elements/body/bodyElement";
import { HeadlessCaptureBackend } from "@tuidom/headless-backend/headlessCaptureBackend";
import { expect, test } from "vitest";

import type { Message, MessageBlock, TextSpan } from "../protocol/Protocol.ts";

import type { CellBox, ImageCells, ImageLoader } from "./ImageLoader.ts";
import { MessageFeedElement } from "./MessageFeedElement.ts";
import { MessageItem, messageLinks, type MessagePlace } from "./MessageItem.ts";

const PLACE: MessagePlace = { day: null, time: "10:00", continues: false, first: true };
const FLAT: MessagePlace = { ...PLACE, continues: true };

interface Cell {
    readonly char: string;
    readonly fg: number;
    readonly bg: number;
    readonly style: number;
}

interface Drawing {
    readonly lines: string[];
    readonly cell: (x: number, y: number) => Cell;
    readonly asked: [string, CellBox][];
}

function message(blocks: readonly MessageBlock[], fields: Partial<Message> = {}): Message {
    return {
        ts: "1",
        kind: "message",
        author: { id: "U1", name: "Ada Lovelace", avatar: null },
        blocks,
        edited: false,
        reactions: [],
        replyCount: 0,
        ...fields,
    };
}

function text(spans: string | readonly TextSpan[], prefix = ""): MessageBlock {
    return { kind: "text", prefix, spans: typeof spans === "string" ? [{ text: spans }] : spans };
}

function draw(
    source: Message,
    place: MessagePlace,
    {
        width = 30,
        picture = null,
        hyperlinks = false,
    }: { width?: number; picture?: ImageCells | null; hyperlinks?: boolean } = {},
): Drawing {
    const asked: [string, CellBox][] = [];
    const ask = (url: string, box: CellBox): ImageCells | null => {
        asked.push([url, box]);
        return picture;
    };
    const item = new MessageItem(
        source,
        place,
        { picture: ask, halfBlocks: ask } as unknown as ImageLoader,
        hyperlinks,
    );
    const feed = new MessageFeedElement();
    feed.setItems([item]);
    const height = item.height(width);
    const backend = new HeadlessCaptureBackend(new Size(width, height));
    const body = new BodyElement();
    body.setContent(feed);
    const app = new TuiApplication(backend);
    app.root = body;
    app.run();
    const { cells } = backend.captureFrame();
    const cell = (x: number, y: number): Cell => cells[y * width + x] as Cell;
    return {
        asked,
        cell,
        lines: Array.from({ length: height }, (_, y) =>
            Array.from({ length: width }, (_empty, x) => cell(x, y).char)
                .join("")
                .trimEnd(),
        ),
    };
}

/** Строки содержимого без отступа под аватар. */
function body(blocks: readonly MessageBlock[], width = 30): string[] {
    return draw(message(blocks), FLAT, { width }).lines.map((line) => line.slice(5));
}

test("a message has a header and at least the height of the avatar", () => {
    const { lines, cell, asked } = draw(message([]), PLACE);

    expect(lines).toEqual([" AL  Ada Lovelace  10:00", ""]);
    expect([cell(5, 0).style, cell(18, 0).style]).toEqual([StyleFlags.Bold, StyleFlags.Dim]);
    expect(cell(0, 0).bg).toBe(cell(3, 1).bg);
    expect(cell(4, 0).bg).toBe(-1);
    expect(asked).toEqual([]);
});

test("a continued message has neither", () => {
    expect(draw(message([text("and one more")]), FLAT).lines).toEqual(["     and one more"]);
    expect(draw(message([]), FLAT).lines).toEqual([""]);
});

test.each([
    ["grace", " G"],
    ["@build-bot 2", " BB"],
    ["李雷", " ?"],
])("initials of %s", (name, expected) => {
    const { lines } = draw(message([], { author: { id: "", name, avatar: null } }), PLACE);

    expect(lines[0]?.slice(0, 4).trimEnd()).toBe(expected);
});

test("different authors get different colours", () => {
    const color = (id: string): number =>
        draw(message([], { author: { id, name: "x", avatar: null } }), PLACE).cell(0, 0).bg;

    expect(color("U1")).not.toBe(color("U2"));
    expect(color("U1")).toBe(color("U1"));
});

test("the avatar is a square of half blocks, initials until it loads", () => {
    const author = { id: "U1", name: "ada", avatar: "https://a/1" };
    const picture: ImageCells = (column, row) => ({ char: String(row * 4 + column), fg: 1, bg: 2 });

    expect(draw(message([], { author }), PLACE).lines[0]?.slice(0, 4)).toBe(" A  ");
    const { lines, asked } = draw(message([], { author }), PLACE, { picture });

    expect(lines.map((line) => line.slice(0, 4))).toEqual(["0123", "4567"]);
    expect(asked[0]).toEqual(["https://a/1", { columns: 4, rows: 2 }]);
});

test("a day starts with a separator; messages of different authors are apart", () => {
    const blocks = [text("hi")];

    expect(draw(message(blocks), { ...PLACE, day: "Сегодня" }, { width: 14 }).lines).toEqual([
        "── Сегодня ───",
        "",
        " AL  Ada Lovel",
        "     hi",
    ]);
    expect(draw(message(blocks), { ...PLACE, first: false }).lines[0]).toBe("");
    expect(draw(message(blocks), { ...FLAT, first: false }).lines).toEqual(["     hi"]);
    expect(draw(message(blocks), { ...FLAT, first: false, day: "Сегодня" }).lines[0]).toBe("");
});

test("a system event is one dim line with the time", () => {
    const { lines, cell } = draw(
        message([text([{ text: "ada" }, { text: " вошёл" }]), { kind: "divider" }], { kind: "system" }),
        PLACE,
    );

    expect(lines).toEqual(["     ada вошёл  10:00"]);
    expect(cell(5, 0).style).toBe(StyleFlags.Dim);
});

test("text wraps by words and list items hang behind their marker", () => {
    expect(body([text("one two three"), text("one two", "  • ")], 14)).toEqual([
        "one two",
        "three",
        "  • one",
        "    two",
    ]);
    expect(body([text("ab", "      • ")], 8)).toHaveLength(2);
});

test("styles of the text", () => {
    const { cell } = draw(
        message([
            text([
                { text: "b", bold: true },
                { text: "i", italic: true },
                { text: "s", strike: true },
                { text: "c", code: true },
                { text: "o", mention: "other" },
                { text: "m", mention: "me" },
                { text: "l", url: "https://example.com", bold: true },
                { text: "p" },
            ]),
        ]),
        FLAT,
    );
    const at = (index: number): Cell => cell(5 + index, 0);

    expect([0, 1, 2, 3, 4, 5, 6, 7].map((index) => at(index).style)).toEqual([
        StyleFlags.Bold,
        StyleFlags.Italic,
        StyleFlags.Strikethrough,
        StyleFlags.None,
        StyleFlags.None,
        StyleFlags.Bold,
        StyleFlags.Bold | StyleFlags.Underline,
        StyleFlags.None,
    ]);
    const [code, other, me, link, plain] = [at(3), at(4), at(5), at(6), at(7)];
    expect(code.bg).not.toBe(plain.bg);
    expect(me.bg).not.toBe(plain.bg);
    expect(other.fg).toBe(link.fg);
    expect(new Set([code.fg, other.fg, me.fg, plain.fg]).size).toBe(4);
});

test("a link carries its address when the terminal understands it", () => {
    const spans = [
        { text: "ab", url: "https://example.com/x" },
        { text: "c", url: "https://example.com/y" },
    ];
    const { cell } = draw(message([text(spans)]), FLAT, { hyperlinks: true });
    const id = (x: number): string | undefined => /id=(\w+);/.exec(cell(x, 0).char)?.[1];

    // eslint-disable-next-line no-control-regex -- сверяем саму последовательность
    expect(cell(5, 0).char).toMatch(/^\x1b\]8;id=\w+;https:\/\/example\.com\/x\x1b\\a\x1b\]8;;\x1b\\$/);
    expect(id(5)).toBe(id(6));
    expect(id(5)).not.toBe(id(7));
    expect(cell(8, 0).char).toBe(" ");
    expect(draw(message([text(spans)]), FLAT).cell(5, 0).char).toBe("a");
});

test.each(["javascript:alert(1)", "file:///etc/passwd", "not a url"])("%s is not a link", (url) => {
    const { cell } = draw(message([text([{ text: "x", url }])]), FLAT, { hyperlinks: true });

    expect(cell(5, 0)).toMatchObject({ char: "x", style: StyleFlags.None });
});

test("an address cannot smuggle an escape sequence", () => {
    const { cell } = draw(message([text([{ text: "x", url: "https://a.b/\x1b\\\x07c" }])]), FLAT, { hyperlinks: true });

    expect(cell(5, 0).char).toContain(";https://a.b/%1B/%07c\x1b\\x");
});

test("code keeps its lines on a background up to the edge", () => {
    const { lines, cell } = draw(message([{ kind: "code", text: "a = 1\n\nb" }]), FLAT);

    expect(lines).toEqual(["     a = 1", "", "     b"]);
    expect([0, 1, 2].map((y) => cell(29, y).bg)).toEqual([cell(5, 0).bg, cell(5, 0).bg, cell(5, 0).bg]);
    expect(cell(4, 0).bg).not.toBe(cell(5, 0).bg);
});

test("quotes and cards have an edge, coloured if Slack said so", () => {
    const blocks: MessageBlock[] = [
        {
            kind: "bar",
            color: null,
            blocks: [text("one two x"), { kind: "bar", color: "#ff0000", blocks: [text("x")] }],
        },
    ];
    const { lines, cell } = draw(message(blocks), FLAT, { width: 14 });

    expect(lines).toEqual(["     ┃ one two", "     ┃ x", "     ┃ ┃ x"]);
    expect(cell(5, 0).style).toBe(StyleFlags.Dim);
    expect(cell(7, 2).fg).toBe(0xff0000);
});

test("a divider takes the width of the text", () => {
    expect(body([{ kind: "divider" }], 10)).toEqual(["─────"]);
});

test("edited, reactions and replies follow the text", () => {
    const { lines, cell } = draw(
        message([text("hi")], {
            edited: true,
            reactions: [
                { name: "parrot", emoji: ":parrot:", count: 3, mine: true },
                { name: "x", emoji: "x", count: 1, mine: false },
            ],
            replyCount: 2,
        }),
        FLAT,
        { width: 40 },
    );

    expect(lines).toEqual(["     hi", "     (изменено)", "     :parrot:\u00A03  x\u00A01  ↳\u00A02\u00A0ответа"]);
    expect([cell(5, 2).style, cell(17, 2).style]).toEqual([StyleFlags.Bold, StyleFlags.None]);
    expect(cell(5, 2).fg).not.toBe(cell(17, 2).fg);
    expect(cell(22, 2)).toMatchObject({ char: "↳", fg: cell(5, 2).fg });
});

test.each([
    [1, "1 ответ"],
    [3, "3 ответа"],
    [5, "5 ответов"],
    [21, "21 ответ"],
])("%i replies", (replyCount, expected) => {
    expect(draw(message([], { replyCount }), FLAT).lines[0]?.replaceAll("\u00A0", " ")).toBe(`     ↳ ${expected}`);
});

test.each([
    ["natural size", 200, 100, 80, { columns: 20, rows: 5 }],
    ["no higher than ten rows", 1000, 1000, 80, { columns: 20, rows: 10 }],
    ["no wider than sixty columns", 6000, 600, 100, { columns: 60, rows: 3 }],
    ["no wider than the window", 400, 200, 25, { columns: 20, rows: 5 }],
    ["never empty", 1, 1, 80, { columns: 1, rows: 1 }],
    ["never empty when thin", 5000, 1, 80, { columns: 60, rows: 1 }],
    ["unknown size", null, null, 80, { columns: 40, rows: 10 }],
    ["known height only", null, 100, 80, { columns: 40, rows: 10 }],
    ["half-known size", 100, null, 80, { columns: 40, rows: 10 }],
])("an image: %s", (_name, width, height, windowWidth, box) => {
    const image: MessageBlock = { kind: "image", image: { url: "https://f/1", width, height } };
    const { asked, lines } = draw(message([image]), FLAT, { width: windowWidth });

    expect(asked[0]).toEqual(["https://f/1", box]);
    expect(lines).toHaveLength(box.rows);
});

test("an image is framed until it loads and keeps the background where it has none", () => {
    const image: MessageBlock = { kind: "image", image: { url: "https://f/1", width: 40, height: 60 } };
    const picture: ImageCells = (column, row) => ({
        char: `${(column + row) % 10}`,
        fg: 5,
        bg: column === 0 ? null : 7,
    });

    expect(body([image])).toEqual(["·┈┈·", "┊  ┊", "·┈┈·"]);
    const { lines, cell } = draw(message([{ kind: "bar", color: null, blocks: [image] }]), FLAT, { picture });

    expect(lines).toEqual(["     ┃ 0123", "     ┃ 1234", "     ┃ 2345"]);
    expect([cell(7, 0).bg, cell(8, 0).bg, cell(8, 0).fg]).toEqual([-1, 7, 5]);
});

test("links of a message, nested ones too, each once", () => {
    expect(
        messageLinks([
            text([{ text: "a", url: "https://a" }, { text: "plain" }, { text: "x", url: "file:///x" }]),
            text([
                { text: "h", url: "http://h" },
                { text: "m", url: "mailto:a@b.c" },
            ]),
            { kind: "divider" },
            {
                kind: "bar",
                color: null,
                blocks: [text([{ text: "b", url: "https://b" }]), text([{ text: "a", url: "https://a" }])],
            },
        ]),
    ).toEqual(["https://a/", "http://h/", "mailto:a@b.c", "https://b/"]);
});

test("the eight colours of the initials", () => {
    const colors = Array.from("ABCDEFGH", (id) => {
        const { cell } = draw(message([], { author: { id, name: "x", avatar: null } }), PLACE);
        return cell(0, 0).bg;
    });

    expect(new Set(colors).size).toBe(8);
});

test("the margin is everything above the message itself", () => {
    const margin = (place: Partial<MessagePlace>): number =>
        new MessageItem(message([]), { ...PLACE, ...place }, {} as unknown as ImageLoader, false).margin(20);

    expect(margin({})).toBe(0);
    expect(margin({ first: false })).toBe(1);
    expect(margin({ first: false, day: "Сегодня" })).toBe(3);
});

test("the item takes plain colours from the feed and stays within the width", () => {
    const cells = new Map<string, Partial<Cell>>();
    const canvas = {
        setCell: ({ x, y }: { x: number; y: number }, cell: Partial<Cell>) => cells.set(`${x}:${y}`, cell),
    };
    const item = new MessageItem(
        message([text("a"), { kind: "code", text: "b" }]),
        { ...FLAT, day: "Сегодня" },
        {} as unknown as ImageLoader,
        false,
    );

    item.paint(new RenderContext(canvas as unknown as RenderContext["canvas"]), 10, {
        foreground: 1,
        background: 2,
        marginBackground: 4,
        resolve: () => 3,
    });

    expect(cells.get("0:0")).toMatchObject({ char: "─", bg: 4 });
    expect(cells.get("5:2")).toMatchObject({ char: "a", fg: 1, bg: 2 });
    expect(cells.get("9:3")).toMatchObject({ char: " ", fg: 3, bg: 3 });
    expect(cells.has("10:3")).toBe(false);
});

test("the parts of one link are joined by an id computed from the address", () => {
    const { cell } = draw(message([text([{ text: "x", url: "https://example.com/x" }])]), FLAT, { hyperlinks: true });
    const { cell: other } = draw(message([text([{ text: "x", url: "https://example.com/aa" }])]), FLAT, {
        hyperlinks: true,
    });

    expect(cell(5, 0).char).toContain("id=jsfaa8;");
    expect(other(5, 0).char).toContain("id=1989eiw;");
});

test("knows which reaction is drawn in a cell", () => {
    const reactions = [
        { name: "+1", emoji: "👍", count: 2, mine: true },
        { name: "parrot", emoji: ":parrot:", count: 1, mine: false },
    ];
    const item = new MessageItem(message([text("hi")], { reactions }), FLAT, {} as unknown as ImageLoader, false);
    const at = (x: number, y = 1): string | null => item.reactionAt(30, x, y);

    // `     👍 2  :parrot: 1`
    expect([4, 5, 6, 8, 9, 10, 11, 20, 21].map((x) => at(x))).toEqual([
        null,
        "+1",
        "+1",
        "+1",
        null,
        null,
        "parrot",
        "parrot",
        null,
    ]);
    expect([at(5, 0), at(5, 2)]).toEqual([null, null]);
});
