import { afterEach, beforeEach, expect, test, vi } from "vitest";

import type { DaemonClient } from "../../client/DaemonClient.ts";
import { TestDaemon } from "../../testing/TestDaemon.ts";

let daemon: TestDaemon;
let client: DaemonClient;

beforeEach(async () => {
    daemon = await TestDaemon.start();
    daemon.slack.emoji = ["shipit"];
    client = await daemon.signIn();
});

afterEach(async () => {
    await daemon[Symbol.asyncDispose]();
});

async function find(query: string): Promise<string[]> {
    return (await client.call("emoji.find", { query })).map(({ name }) => name);
}

test("finds emoji of the workspace next to the standard ones", async () => {
    expect(await find("ship")).toEqual(["ship", "shipit", "passenger_ship", "place_of_worship"]);
    expect(await find(" :shipit: ")).toEqual(["shipit"]);
});

test("asks Slack once while a name is being typed and again when the choice starts anew", async () => {
    const asked = vi.spyOn(daemon.slack, "customEmoji");
    await find("s");
    await find("sh");
    expect(asked).toHaveBeenCalledTimes(1);
    daemon.slack.emoji = ["shipped"];
    expect(await find("shipp")).toEqual([]);

    expect(await find("")).toHaveLength(8);
    expect(await find("shipp")).toEqual(["shipped"]);
    expect(await find(":")).toHaveLength(8);
    expect(asked).toHaveBeenCalledTimes(3);
});

test("another session has its own emoji", async () => {
    await find("shipit");
    await client.call("auth.logout", {});
    daemon.slack.emoji = ["other-team"];
    await client.call("auth.login", { method: "browser", wait: false, team: null });

    expect(await find("other-team")).toEqual(["other-team"]);
    expect(await find("shipit")).toEqual([]);
});

test("without access to the list there are still the standard ones", async () => {
    daemon.slack.emoji = null;

    expect(await find("tada")).toEqual(["tada"]);
});
