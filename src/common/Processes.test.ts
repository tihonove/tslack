import { spawnSync } from "node:child_process";

import { expect, test } from "vitest";

import { isProcessRunning } from "./Processes.ts";

test("tells a living process from a finished one", () => {
    const { pid } = spawnSync(process.execPath, ["-e", ""]);

    expect(isProcessRunning(process.pid)).toBe(true);
    expect(isProcessRunning(pid)).toBe(false);
});
