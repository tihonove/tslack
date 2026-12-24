import { expect, test } from "vitest";

import { emojiSymbol, emojiText } from "./Emoji.ts";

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
