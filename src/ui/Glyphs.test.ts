import { expect, test } from "vitest";

import { glyphs, widthOf, wrap } from "./Glyphs.ts";

function wrapped(text: string, width: number): string[] {
    return wrap(glyphs(text), width).map((line) => line.map(({ char }) => char).join(""));
}

test.each([
    ["fits as is", 10, ["fits as is"]],
    ["one two three", 7, ["one two", "three"]],
    ["one two three", 8, ["one two ", "three"]],
    ["one twothree", 6, ["one ", "twothr", "ee"]],
    ["abcdefgh", 3, ["abc", "def", "gh"]],
    ["a\n\nb", 5, ["a", "", "b"]],
    ["", 5, [""]],
    ["ab 👍👍", 5, ["ab ", "👍👍"]],
    ["a 👍", 1, ["a", "👍"]],
])("wraps %j at %i", (text, width, lines) => {
    expect(wrapped(text, width)).toEqual(lines);
});

test("an escape sequence from a message never reaches the terminal", () => {
    expect(
        glyphs("a\x1b]0;x\x07\u009bb\r\t\u202ec")
            .map(({ char }) => char)
            .join(""),
    ).toBe("a]0;xb    c");
});

test("counts cells, not characters", () => {
    const line = glyphs("a👍🏽é\u200b");

    expect(line.map(({ width }) => width)).toEqual([1, 2, 1]);
    expect(widthOf(line)).toBe(4);
});
