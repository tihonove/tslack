import { Point, Size } from "@tuidom/core/common/geometryPromitives";
import { RenderContext } from "@tuidom/core/dom/tuiElement";
import type { MouseToken } from "@tuidom/core/input/rawTerminalToken";
import { TestApp } from "@tuidom/testing/TestApp";
import { beforeEach, expect, test } from "vitest";

import { type FeedItem, MessageFeedElement } from "./MessageFeedElement.ts";

const CURSOR = 0x112233;
const HOVER = 0x445566;

/** Сообщение, в котором каждая строка подписана: `a0`, `a1`… Узкой ленте нужно вдвое больше строк. */
function item(id: string, lines: number, margin = 0): FeedItem {
    const height = (width: number): number => (width < 10 ? lines * 2 : lines);
    return {
        id,
        height,
        margin: () => margin,
        paint: (context, width, { foreground, background }) => {
            for (let y = 0; y < height(width); y++)
                context.drawText(0, y, `${id}${y}`, { fg: foreground, bg: background });
        },
    };
}

let feed: MessageFeedElement;
let app: TestApp;

beforeEach(() => {
    feed = new MessageFeedElement();
    app = TestApp.createWithContent(feed, new Size(10, 4), {
        "list.inactiveSelectionBackground": CURSOR,
        "list.hoverBackground": HOVER,
    });
    feed.focus();
});

function show(...items: FeedItem[]): void {
    feed.setItems(items);
    app.render();
}

function lines(): string {
    app.render();
    return app.backend
        .screenToString()
        .split("\n")
        .map((line) => line.trim())
        .join(" ")
        .trim();
}

function press(...keys: string[]): string {
    for (const key of keys) {
        app.sendKey(key);
        app.render();
    }
    return lines();
}

function mouse(action: MouseToken["action"], button: MouseToken["button"], y: number): void {
    app.backend.simulateMouse({
        kind: "mouse",
        button,
        action,
        x: 1,
        y: y + 1,
        shiftKey: false,
        altKey: false,
        ctrlKey: false,
        raw: "",
    });
}

function click(y: number, button: "left" | "right" = "left"): void {
    mouse("press", button, y);
    mouse("release", button, y);
}

test("starts at the end and shows a tall message partially", () => {
    show(item("a", 3), item("b", 3));

    expect(lines()).toBe("a2 b0 b1 b2");
    expect(feed.cursorId).toBe("b");
    expect(feed.inspectState()).toEqual({ cursor: "b", scrollTop: 2, contentHeight: 6 });
});

test("a short feed stays at the top", () => {
    show(item("a", 2));

    expect(lines()).toBe("a0 a1");
    expect(press("ArrowUp", "PageUp", "ArrowDown", "PageDown")).toBe("a0 a1");
});

test("arrows go from message to message and scroll only as far as needed", () => {
    show(item("a", 2), item("b", 2), item("c", 2));

    expect(press("ArrowUp")).toBe("b0 b1 c0 c1");
    expect(feed.cursorId).toBe("b");
    expect(press("ArrowUp")).toBe("a0 a1 b0 b1");
    expect(press("ArrowUp")).toBe("a0 a1 b0 b1");
    expect(feed.cursorId).toBe("a");
    expect(press("ArrowDown")).toBe("a0 a1 b0 b1");
    expect(press("ArrowDown")).toBe("b0 b1 c0 c1");
    expect(press("ArrowDown")).toBe("b0 b1 c0 c1");
    expect(feed.cursorId).toBe("c");
});

test("arrows scroll through a message taller than the screen before leaving it", () => {
    show(item("a", 1), item("b", 9), item("c", 1));

    expect(press("ArrowUp")).toBe("b5 b6 b7 b8");
    expect(feed.cursorId).toBe("b");
    expect(press("ArrowUp")).toBe("b2 b3 b4 b5");
    expect(press("ArrowUp")).toBe("b0 b1 b2 b3");
    expect(feed.cursorId).toBe("b");
    expect(press("ArrowUp")).toBe("a0 b0 b1 b2");
    expect(feed.cursorId).toBe("a");

    expect(press("ArrowDown")).toBe("b0 b1 b2 b3");
    expect(feed.cursorId).toBe("b");
    expect(press("ArrowDown")).toBe("b3 b4 b5 b6");
    expect(press("ArrowDown")).toBe("b5 b6 b7 b8");
    expect(press("ArrowDown")).toBe("b6 b7 b8 c0");
    expect(feed.cursorId).toBe("c");
});

test("a tall message is entered from below at its end", () => {
    show(item("a", 9), item("b", 4));

    expect(press("ArrowUp")).toBe("a5 a6 a7 a8");
});

test("pages, Home and End", () => {
    show(item("a", 4), item("b", 4), item("c", 4));

    expect(press("PageUp")).toBe("b1 b2 b3 c0");
    expect(feed.cursorId).toBe("c");
    expect(press("Home")).toBe("a0 a1 a2 a3");
    expect(feed.cursorId).toBe("a");
    expect(press("PageDown")).toBe("a3 b0 b1 b2");
    expect(press("End")).toBe("c0 c1 c2 c3");
    expect(feed.cursorId).toBe("c");
    expect(press("x")).toBe("c0 c1 c2 c3");
});

test("the wheel only scrolls; the next arrow brings the cursor to what is on the screen", () => {
    show(item("a", 4), item("b", 2), item("c", 2), item("d", 4));

    mouse("scroll-up", "none", 1);
    mouse("scroll-up", "none", 1);
    expect(lines()).toBe("a2 a3 b0 b1");
    expect(feed.cursorId).toBe("d");
    expect(press("ArrowUp")).toBe("a2 a3 b0 b1");
    expect(feed.cursorId).toBe("b");

    press("Home");
    mouse("scroll-down", "none", 1);
    mouse("scroll-down", "none", 1);
    expect(lines()).toBe("c0 c1 d0 d1");
    press("ArrowDown");
    expect(feed.cursorId).toBe("c");
});

test("a left click moves the cursor, a click below the messages does nothing", () => {
    show(item("a", 1), item("b", 2));

    click(0);
    expect(feed.cursorId).toBe("a");
    click(2);
    expect(feed.cursorId).toBe("b");
    click(0, "right");
    click(3);
    expect(feed.cursorId).toBe("b");
    click(0);
    click(1);
    expect(feed.cursorId).toBe("b");
});

test("the message under the cursor is highlighted without its margin, and only with focus", () => {
    show(item("a", 1), item("b", 3, 1));
    const backgrounds = (): boolean[] => [0, 1, 2, 3].map((y) => app.backend.getBgAt(new Point(9, y)) === CURSOR);

    expect(backgrounds()).toEqual([false, false, true, true]);
    feed.blur();
    app.render();
    expect(backgrounds()).toEqual([false, false, false, false]);
});

test("at the end a new message scrolls the feed and takes the cursor", () => {
    show(item("a", 3), item("b", 3));

    show(item("a", 3), item("b", 3), item("c", 2));

    expect(lines()).toBe("b1 b2 c0 c1");
    expect(feed.cursorId).toBe("c");
});

test("in the history a new message moves nothing until the reader returns to the end", () => {
    show(item("a", 3), item("b", 3), item("c", 3));
    press("Home");
    mouse("scroll-down", "none", 0);
    press("ArrowDown");
    expect(lines()).toBe("b0 b1 b2 c0");

    show(item("a", 5), item("b", 3), item("c", 3), item("d", 3));
    expect(lines()).toBe("b0 b1 b2 c0");
    expect(feed.cursorId).toBe("b");

    feed.scrollToEnd();
    expect(lines()).toBe("c2 d0 d1 d2");
    expect(feed.cursorId).toBe("d");
});

test("a changed width keeps the message at the top of the screen", () => {
    show(item("a", 3), item("b", 3), item("c", 9));
    press("Home", "PageDown", "PageDown");
    expect(lines()).toBe("c0 c1 c2 c3");

    app.backend.resize(new Size(9, 4));
    expect(lines()).toBe("c0 c1 c2 c3");
});

test("when the message on the screen disappears the feed stays where it was", () => {
    show(item("a", 3), item("b", 3), item("c", 3));
    press("Home", "ArrowDown");
    expect(feed.cursorId).toBe("b");

    show(item("x", 4), item("y", 5));

    expect(lines()).toBe("x2 x3 y0 y1");
    expect(feed.cursorId).toBe("y");
});

test("a message that became shorter stays on the screen", () => {
    show(item("a", 9), item("b", 9));
    press("Home", "ArrowDown", "ArrowDown");
    expect(lines()).toBe("a5 a6 a7 a8");

    show(item("a", 2), item("b", 9));

    expect(lines()).toBe("a1 b0 b1 b2");
});

test("keys pressed before the first frame do no harm", () => {
    feed.setItems([item("a", 1), item("b", 1)]);
    app.sendKey("ArrowUp");

    expect(lines()).toBe("a0 b0");
    expect(feed.cursorId).toBe("a");
});

test("an empty feed ignores everything", () => {
    show();
    press("ArrowUp", "ArrowDown", "Home", "End", "PageUp");
    click(0);

    expect(lines()).toBe("");
    expect(feed.cursorId).toBeNull();
    expect(feed.contentWidth).toBe(10);
});

test("a press gives the focus, and only a full click moves the cursor", () => {
    show(item("a", 1), item("b", 1));
    feed.blur();

    mouse("press", "left", 0);
    expect([feed.isFocused, feed.cursorId]).toEqual([true, "b"]);
    mouse("release", "left", 0);
    expect(feed.cursorId).toBe("a");
});

test("a message just outside the screen is already outside", () => {
    show(item("a", 4), item("b", 3), item("c", 3));
    mouse("scroll-up", "none", 1);
    expect(press("ArrowDown")).toBe("a3 b0 b1 b2");
    expect(feed.cursorId).toBe("a");

    show(item("a", 3), item("b", 4), item("c", 3));
    press("Home");
    mouse("scroll-down", "none", 1);
    expect(press("ArrowUp")).toBe("b0 b1 b2 b3");
    expect(feed.cursorId).toBe("b");
});

test("having scrolled back to the end, the feed follows new messages again", () => {
    show(item("a", 4), item("b", 4));
    press("Home", "PageDown");
    mouse("scroll-down", "none", 1);

    show(item("a", 4), item("b", 4), item("c", 1));

    expect(lines()).toBe("b1 b2 b3 c0");
});

test("a message in the middle that became shorter stays on the screen", () => {
    show(item("z", 1), item("a", 9), item("b", 9));
    press("Home", "PageDown", "PageDown");
    expect(lines()).toBe("a5 a6 a7 a8");

    show(item("z", 1), item("a", 2), item("b", 9));

    expect(lines()).toBe("a1 b0 b1 b2");
});

test("only messages on the screen are painted", () => {
    const painted = new Set<string>();
    const spied = (id: string, height: number): FeedItem => ({
        id,
        height: () => height,
        margin: () => 0,
        paint: () => painted.add(id),
    });
    show(spied("a", 3), spied("b", 4), spied("c", 3));
    press("Home");
    painted.clear();

    mouse("scroll-down", "none", 1);
    app.render();

    expect([...painted]).toEqual(["b"]);
});

test("the highlight ends with the message", () => {
    show(item("a", 1), item("b", 1));

    expect([0, 1, 2].map((y) => app.backend.getBgAt(new Point(9, y)) === CURSOR)).toEqual([false, true, false]);
});

test("a feed that was given nothing is empty", () => {
    expect(lines()).toBe("");
    expect(feed.contentWidth).toBe(10);
});

test("nothing is painted outside the feed", () => {
    show(item("a", 3), item("b", 3));
    const cells: string[] = [];
    const canvas = { setCell: ({ x, y }: Point) => cells.push(`${x}:${y}`) };

    feed.render(new RenderContext(canvas as unknown as RenderContext["canvas"]));

    expect(new Set(cells).size).toBe(40);
    expect(cells).not.toContain("0:-1");
});

test("a moved cursor is redrawn at once, even if nothing scrolls", () => {
    show(item("a", 1), item("b", 1));

    app.sendKey("ArrowUp");

    expect(app.backend.getBgAt(new Point(9, 0))).toBe(CURSOR);
});

/** Чем подсвечена каждая строка экрана: курсором, мышью или ничем. Кадр сам не просит. */
function highlights(): string {
    const marks = new Map([
        [CURSOR, "C"],
        [HOVER, "h"],
    ]);
    return [0, 1, 2, 3].map((y) => marks.get(app.backend.getBgAt(new Point(9, y))) ?? "-").join("");
}

test("the message under the mouse is highlighted, the cursor stays more visible and where it was", () => {
    show(item("a", 2, 1), item("b", 1), item("c", 1));
    expect(highlights()).toBe("---C");

    mouse("move", "none", 1);
    expect(highlights()).toBe("-h-C");
    mouse("move", "none", 2);
    expect(highlights()).toBe("--hC");
    mouse("move", "none", 3);
    expect(highlights()).toBe("---C");
    expect(feed.cursorId).toBe("c");

    feed.blur();
    app.render();
    expect(highlights()).toBe("---h");
});

test("below the last message there is nothing to highlight", () => {
    show(item("a", 1), item("b", 1));
    mouse("move", "none", 0);
    mouse("move", "none", 2);

    expect(highlights()).toBe("-C--");
});

test("scrolling brings another message under a mouse that does not move", () => {
    show(item("a", 3), item("b", 3), item("c", 1));
    mouse("move", "none", 0);
    expect(highlights()).toBe("hhhC");

    mouse("scroll-up", "none", 0);
    expect(lines()).toBe("a0 a1 a2 b0");
    expect(highlights()).toBe("hhh-");
});

test("the highlight goes away with the mouse", () => {
    show(item("a", 1), item("b", 1));
    mouse("move", "none", 0);
    expect(highlights()).toBe("hC--");

    mouse("move", "none", 4);

    expect(highlights()).toBe("-C--");
});

test("moving the mouse within one message redraws nothing", () => {
    let paints = 0;
    show({ ...item("a", 3), paint: () => paints++ }, item("b", 1));
    mouse("move", "none", 0);
    paints = 0;

    mouse("move", "none", 1);
    expect(paints).toBe(0);
    mouse("move", "none", 3);
    expect(paints).toBe(1);
});

test("a left click tells which cell of the message was hit", () => {
    const clicks: unknown[] = [];
    show(item("a", 3), item("b", 3));
    click(0);
    feed.onItemClick = (...args) => clicks.push(args);

    click(0);
    click(2);
    click(2, "right");

    // Мышь теста стоит во втором столбце.
    expect(clicks).toEqual([
        ["a", 0, 2],
        ["b", 0, 1],
    ]);
});

test("tells the visible rows of the message under the cursor", () => {
    show(item("a", 3), item("b", 2), item("c", 9));
    expect(feed.cursorRows).toEqual({ top: 0, bottom: 3 });

    press("Home");
    expect(feed.cursorRows).toEqual({ top: 0, bottom: 2 });
    press("ArrowDown");
    expect(feed.cursorRows).toEqual({ top: 2, bottom: 3 });
    press("End");
    mouse("scroll-up", "none", 0);
    expect(feed.cursorRows).toEqual({ top: 0, bottom: 3 });
    mouse("scroll-up", "none", 0);
    mouse("scroll-up", "none", 0);
    mouse("scroll-up", "none", 0);
    // Курсор уехал за нижний край.
    expect(feed.cursorRows).toEqual({ top: 3, bottom: 3 });
});
