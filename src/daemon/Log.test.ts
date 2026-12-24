import { expect, test } from "vitest";

import { TestClock } from "../testing/TestClock.ts";
import { TestTerminal } from "../testing/TestTerminal.ts";

import { Log } from "./Log.ts";

test.each([
    { tty: false, line: "2023-11-14T22:13:20.007Z hello\n" },
    { tty: true, line: "22:13:20.007 hello\n" },
])("stamps every line, in a terminal (tty=$tty) without the date", ({ tty, line }) => {
    const terminal = new TestTerminal({ tty });

    new Log(terminal, new TestClock("2023-11-14T22:13:20.007Z")).write("hello");

    expect(terminal.errors).toBe(line);
    expect(terminal.output).toBe("");
});
