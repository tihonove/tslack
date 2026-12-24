import { Point, Size } from "@tuidom/core/common/geometryPromitives";
import type { MouseToken } from "@tuidom/core/input/rawTerminalToken";
import { TestApp } from "@tuidom/testing/TestApp";
import { beforeEach, expect, test, vi } from "vitest";

import type { EmojiChoice, Reaction } from "../protocol/Protocol.ts";

import { ReactionPicker } from "./ReactionPicker.ts";

const SELECTED = 0x112233;
const MINE: Reaction = { name: "thumbsup", emoji: "👍", count: 2, mine: true };
const THEIRS: Reaction = { name: "parrot", emoji: ":parrot:", count: 1, mine: false };

let app: TestApp;
let chosen: [string, boolean][];

beforeEach(() => {
    chosen = [];
});

function choice(name: string, emoji = `:${name}:`): EmojiChoice {
    return { name, emoji };
}

async function open(
    reactions: readonly Reaction[],
    find: (query: string) => Promise<readonly EmojiChoice[]>,
): Promise<ReactionPicker> {
    const picker = new ReactionPicker(reactions, find, (name, on) => chosen.push([name, on]));
    app = TestApp.createWithContent(picker, new Size(40, 12), { "menu.selectionBackground": SELECTED });
    picker.input.focus();
    await settle();
    return picker;
}

async function settle(): Promise<void> {
    await new Promise((resolve) => setImmediate(resolve));
    app.render();
}

function lines(): string[] {
    return app.backend
        .screenToString()
        .split("\n")
        .map((line) => line.trimEnd())
        .filter((line) => line !== "");
}

function selected(): number[] {
    return Array.from({ length: 12 }, (_, y) => y).filter((y) => app.backend.getBgAt(new Point(35, y)) === SELECTED);
}

function mouse(action: MouseToken["action"], y: number): void {
    app.backend.simulateMouse({
        kind: "mouse",
        button: "left",
        action,
        x: 3,
        y: y + 1,
        shiftKey: false,
        altKey: false,
        ctrlKey: false,
        raw: "",
    });
}

test("starts with the reactions of the message, then the frequent ones, eight at most", async () => {
    const popular = ["a", "b", "c", "d", "e", "f", "g"].map((name) => choice(name));
    await open([MINE, THEIRS], async () => [choice("+1", "👍"), ...popular]);

    expect(lines()).toEqual([
        "Реакция: имя эмодзи",
        " 👍 :thumbsup:  2 ✓",
        "    :parrot:  1",
        ...["a", "b", "c", "d", "e", "f"].map((name) => `    :${name}:`),
    ]);
});

test("what is found keeps its order and knows about reactions under another name", async () => {
    await open([MINE], async (query) => (query === "" ? [] : [choice("tada", "🎉"), choice("+1", "👍")]));
    app.sendKey("t");
    await settle();
    expect(lines()).toEqual(["t", " 🎉 :tada:", " 👍 :+1:  2 ✓"]);

    app.sendKey("Enter");
    app.sendKey("ArrowDown");
    app.sendKey("Enter");

    expect(chosen).toEqual([
        ["tada", true],
        ["thumbsup", false],
    ]);
});

test("a reaction of others is joined", async () => {
    await open([THEIRS], async () => []);
    app.sendKey("Enter");

    expect(chosen).toEqual([["parrot", true]]);
});

test("arrows stop at the edges, a new search starts from the top", async () => {
    await open([], async () => [choice("a"), choice("b"), choice("c")]);
    expect(selected()).toEqual([1]);

    app.sendKey("ArrowUp");
    expect(selected()).toEqual([1]);
    app.sendKey("ArrowDown");
    app.sendKey("ArrowDown");
    app.sendKey("ArrowDown");
    expect(selected()).toEqual([3]);
    app.sendKey("ArrowUp");
    expect(selected()).toEqual([2]);

    app.sendKey("x");
    await settle();
    expect(selected()).toEqual([1]);
});

test("the mouse selects by moving and chooses by a click", async () => {
    await open([], async () => [choice("a"), choice("b")]);

    mouse("move", 2);
    expect(selected()).toEqual([2]);
    mouse("move", 5);
    expect(selected()).toEqual([2]);
    mouse("press", 1);
    expect(chosen).toEqual([]);
    mouse("release", 1);
    expect(chosen).toEqual([["a", true]]);
    mouse("press", 6);
    mouse("release", 6);
    expect(chosen).toHaveLength(1);
});

test("nothing found is said; Enter does nothing then and before the first answer", async () => {
    const answers: ((found: readonly EmojiChoice[]) => void)[] = [];
    await open([], () => new Promise((resolve) => answers.push(resolve)));
    app.sendKey("Enter");
    expect(lines()).toEqual(["Реакция: имя эмодзи"]);

    answers[0]?.([]);
    await settle();
    app.sendKey("Enter");

    expect(lines()).toEqual(["Реакция: имя эмодзи", " Ничего не нашлось"]);
    expect(selected()).toEqual([]);
    expect(chosen).toEqual([]);
});

test("a late answer to an earlier query is ignored", async () => {
    const answers = new Map<string, (found: readonly EmojiChoice[]) => void>();
    await open([], (query) => new Promise((resolve) => answers.set(query, resolve)));
    app.sendKey("a");
    app.sendKey("b");

    answers.get("ab")?.([choice("abacus")]);
    answers.get("a")?.([choice("anchor")]);
    await settle();

    expect(lines()).toEqual(["ab", "    :abacus:"]);
});

test("Tab leaves the focus in the field", async () => {
    const find = vi.fn(async () => []);
    const picker = await open([], find);
    app.sendKey("Tab");

    expect(picker.input.isFocused).toBe(true);
    expect(find).toHaveBeenCalledTimes(1);
});

test("takes a fixed place", async () => {
    const picker = await open([], async () => []);

    expect(picker.getMaxIntrinsicWidth()).toBe(36);
    expect(ReactionPicker.size).toEqual(new Size(36, 9));
});
