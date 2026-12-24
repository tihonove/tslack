import type { ChildProcess } from "node:child_process";
import { once } from "node:events";
import { type AddressInfo, createServer } from "node:net";
import { createInterface } from "node:readline";

import { afterEach, beforeEach, expect, test, vi } from "vitest";

import { InspectorClient } from "../dev/InspectorClient.ts";

import { World } from "./helpers/World.ts";

let world: World;

beforeEach(async () => {
    world = await World.create();
    world.signInBrowser();
    expect(await world.run("login", "browser")).toMatchObject({ exitCode: 0 });
});

afterEach(async () => {
    await world[Symbol.asyncDispose]();
});

async function freePort(): Promise<number> {
    const server = createServer().listen(0, "127.0.0.1");
    await once(server, "listening");
    const { port } = server.address() as AddressInfo;
    server.close();
    return port;
}

async function firstLine({ stdout }: ChildProcess): Promise<string> {
    if (stdout === null) throw new Error("у процесса нет stdout");
    for await (const line of createInterface({ input: stdout })) return line;
    throw new Error("процесс ничего не напечатал");
}

test("a window in memory is driven through the inspector: frame, tree, keys, text", async () => {
    await world.slack.post("grace", "Deploy is stuck");
    const window = world.dev("Inspect.ts", "--port", "0", "--headless", "60x10", "open", world.slack.general);
    const url = (await firstLine(window)).replace("Инспектор: ", "");
    using inspector = await InspectorClient.connect(url);
    await vi.waitFor(async () => expect(await inspector.screen()).toContain("     Deploy is stuck"));

    const screen = await inspector.screen();
    expect(screen).toHaveLength(10);
    expect(screen[0]).toBe(" #general");
    expect((await inspector.nodes()).find(({ focused }) => focused)?.type).toBe("MessageFeedElement");

    await inspector.key("Tab");
    await inspector.text("On it");
    expect((await inspector.nodes()).find(({ focused }) => focused)?.type).toBe("InputElement");
    await inspector.key("Enter");
    await vi.waitFor(async () =>
        expect((await inspector.screen()).filter((line) => line === "     On it")).toHaveLength(1),
    );

    const exited = new Promise((resolve) => window.once("exit", resolve));
    await inspector.stop();
    expect(await exited).toBe(0);
});

test("a window in a real terminal shows its tree and accepts no input from the inspector", async () => {
    await world.slack.post("grace", "Deploy is stuck");
    const port = await freePort();
    const window = world.openDev("Inspect.ts", "--port", String(port), "open", world.slack.general);
    await window.shows("Deploy is stuck");
    using inspector = await InspectorClient.connect(`ws://127.0.0.1:${port}`);

    expect((await inspector.nodes()).map(({ type }) => type)).toContain("ConversationView");
    await expect(inspector.key("q")).rejects.toThrow("TUIDom.sendKey: Unknown method");

    window.type("q");
    expect(await window.exited).toBe(0);
});

test("the inspector command shows the tree and the frame to a person", async () => {
    await world.slack.post("grace", "Deploy is stuck");
    const window = world.dev("Inspect.ts", "--port", "0", "--headless", "60x10", "open", world.slack.general);
    const port = new URL((await firstLine(window)).replace("Инспектор: ", "")).port;
    const inspect = async (...args: string[]): Promise<string> =>
        (await world.finish(world.dev("Inspector.ts", "--port", port, ...args))).stdout;

    await vi.waitFor(async () => expect(await inspect("frame")).toContain("\n     Deploy is stuck\n"), 10_000);
    expect(await inspect("tree")).toMatch(/MessageFeedElement.*← фокус/);
    expect(await inspect("key", "Tab")).toContain("\n     Deploy is stuck\n");
    const exited = new Promise((resolve) => window.once("exit", resolve));
    await inspect("stop");
    expect(await exited).toBe(0);
});
