import { expect, test } from "vitest";

import { emojiSymbol, emojiText, popularEmoji, searchEmoji } from "./Emoji.ts";

test.each([
    ["+1", "👍"],
    ["thumbsup", "👍"],
    ["heart", "❤\uFE0F"],
    ["flag-ru", "🇷🇺"],
    ["woman-running", "🏃‍♀\uFE0F"],
    ["wave::skin-tone-2", "👋🏻"],
    ["wave::skin-tone-6", "👋🏿"],
    ["wave::skin-tone-4", "👋🏽"],
    ["wave::skin-tone-5", "👋🏾"],
    ["v::skin-tone-3", "✌🏼"],
    ["woman-running::skin-tone-4", "🏃🏽‍♀\uFE0F"],
    ["party-parrot", null],
])("%s", (name, symbol) => {
    expect(emojiSymbol(name)).toBe(symbol);
});

test("an emoji of the workspace is shown by name", () => {
    expect(emojiText("party-parrot")).toBe(":party-parrot:");
    expect(emojiText("tada")).toBe("🎉");
});

test("frequent emoji", () => {
    expect(popularEmoji().map(({ emoji }) => emoji)).toEqual(["👍", "❤\uFE0F", "😂", "🎉", "👀", "✅", "🙏", "🔥"]);
});

test("search prefers the exact name, then the beginning, then a word, then any part", () => {
    const custom = ["xx-zzq", "qzzqq", "zzqd-long", "zzqd", "zzq", "none"];

    expect(searchEmoji("ZZQ", custom).map(({ name }) => name)).toEqual(["zzq", "zzqd", "zzqd-long", "xx-zzq", "qzzqq"]);
});

test("spaces, dashes and underscores are the same", () => {
    expect(searchEmoji("white check", [])[0]).toEqual({ name: "white_check_mark", emoji: "✅" });
    expect(searchEmoji("party_par", ["party-parrot"])).toEqual([{ name: "party-parrot", emoji: ":party-parrot:" }]);
    expect(searchEmoji("a  b", ["a-b"])).toHaveLength(1);
});

test("one symbol is offered once, eight at most", () => {
    expect(searchEmoji("thumbsup", []).map(({ name }) => name)).toEqual(["thumbsup"]);
    // `runner` и `running` – один символ.
    expect(searchEmoji("runn", []).filter(({ emoji }) => emoji === "🏃")).toHaveLength(1);
    const found = searchEmoji("heart", []);

    expect(found).toHaveLength(8);
    expect(new Set(found.map(({ emoji }) => emoji)).size).toBe(8);
    expect(searchEmoji("no such emoji", [])).toEqual([]);
});
