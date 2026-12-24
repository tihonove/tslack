import { beforeEach, expect, test, vi } from "vitest";

import { TestTerminal } from "../testing/TestTerminal.ts";

import { InlineSelect } from "./InlineSelect.ts";

const OPTIONS = [
    { value: 1, title: "one" },
    { value: 2, title: "two" },
    { value: 3, title: "three" },
];
const HEADER = "\x1b[1mPick\x1b[0m  \x1b[2m↑↓ выбрать · Enter подтвердить · Esc отмена\x1b[0m\n\x1b[?25l";

let terminal: TestTerminal;

beforeEach(() => {
    terminal = new TestTerminal({ tty: true });
});

async function choose(keys: readonly string[]): Promise<number | null> {
    const chosen = new InlineSelect(terminal).choose("Pick", OPTIONS);
    for (const key of keys) {
        const before = terminal.output;
        terminal.type(key);
        await vi.waitFor(() => expect(terminal.output).not.toBe(before));
    }
    return await chosen;
}

test("draws the menu, moves the cursor and folds into one line", async () => {
    expect(await choose(["\x1b[B", "\r"])).toBe(2);

    expect(terminal.output).toBe(
        HEADER +
            "\r\x1b[2K\x1b[36m❯ one\x1b[0m\n\r\x1b[2K  two\n\r\x1b[2K  three\n" +
            "\x1b[3A\r\x1b[2K  one\n\r\x1b[2K\x1b[36m❯ two\x1b[0m\n\r\x1b[2K  three\n" +
            "\x1b[4A\x1b[J\x1b[1mPick:\x1b[0m two\n\x1b[?25h",
    );
    expect(terminal.rawModes).toEqual([true, false]);
    expect(terminal.stdin.isPaused()).toBe(true);
    expect(terminal.stdin.listenerCount("data")).toBe(0);
});

test.each([
    { keys: ["\r"], value: 1 },
    { keys: ["\n"], value: 1 },
    { keys: ["j", "j", "\r"], value: 3 },
    { keys: ["j", "j", "j", "\r"], value: 1 },
    { keys: ["k", "\r"], value: 3 },
    { keys: ["\x1b[A", "\x1b[A", "\r"], value: 2 },
    { keys: ["x", "\r"], value: 1 },
])("keys $keys choose $value", async ({ keys, value }) => {
    expect(await choose(keys)).toBe(value);
});

test.each(["\x1b", "\x03", "q"])("%j cancels", async (key) => {
    expect(await choose([key])).toBeNull();

    expect(terminal.output).toContain("\x1b[4A\x1b[J\x1b[1mPick:\x1b[0m отменено\n\x1b[?25h");
    expect(terminal.rawModes).toEqual([true, false]);
});

test("a second menu works after the first", async () => {
    const select = new InlineSelect(terminal);
    const first = select.choose("Pick", OPTIONS);
    terminal.type("\r");
    await first;
    const second = select.choose("Again", OPTIONS);
    terminal.type("\r");

    expect(await second).toBe(1);
});

test("nothing to choose from is a refusal without a menu", async () => {
    expect(await new InlineSelect(terminal).choose("Pick", [])).toBeNull();

    expect(terminal.output).toBe("");
});

test.each(["stdin", "stdout"] as const)("needs a terminal on %s", async (stream) => {
    terminal[stream].isTTY = false;

    await expect(new InlineSelect(terminal).choose("Pick", OPTIONS)).rejects.toMatchObject({
        code: "no_terminal",
        message: "«Pick»: для выбора нужен терминал",
    });
    expect(terminal.output).toBe("");
});
