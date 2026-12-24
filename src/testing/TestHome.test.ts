import { existsSync } from "node:fs";

import { expect, test, vi } from "vitest";

import { DaemonConnector } from "../client/DaemonConnector.ts";
import { SystemClock } from "../common/Clock.ts";
import { isProcessRunning } from "../common/Processes.ts";

import { TestHome } from "./TestHome.ts";

test("takes the background daemon with it", async () => {
    const home = new TestHome();
    const client = await new DaemonConnector(home, new SystemClock()).connect();
    const { pid } = await client.call("hello", { protocol: 1 });

    home[Symbol.dispose]();

    await vi.waitFor(() => expect(isProcessRunning(pid)).toBe(false));
    expect(existsSync(home.dir)).toBe(false);
});
