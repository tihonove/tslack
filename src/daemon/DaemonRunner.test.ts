import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";

import { afterEach, beforeEach, expect, test, vi } from "vitest";

import { DaemonConnector } from "../client/DaemonConnector.ts";
import { SystemClock } from "../common/Clock.ts";
import { Home } from "../common/Home.ts";
import { TempDir } from "../testing/TempDir.ts";

import { runDaemon } from "./DaemonRunner.ts";

let dir: TempDir;
let home: Home;
let errors: string;

beforeEach(() => {
    dir = new TempDir();
    home = new Home(dir.path);
    errors = "";
    vi.spyOn(process.stderr, "write").mockImplementation((text) => {
        errors += String(text);
        return true;
    });
});

afterEach(() => {
    vi.restoreAllMocks();
    dir[Symbol.dispose]();
});

async function started(): Promise<void> {
    await vi.waitFor(() => expect(errors).toContain("listening on"));
}

test("runs until a client stops it, configured from the environment", async () => {
    const exitCode = runDaemon(home, { TSLACK_SLACK_TOKEN: "xoxp-1" });
    await started();
    const client = await new DaemonConnector(home, new SystemClock()).connect();

    expect(await client.call("auth.methods", {})).toEqual([
        { id: "browser", title: "Сессия из terminal-browser" },
        { id: "emulator", title: "Поддельный Slack" },
    ]);
    expect(await client.call("daemon.stop", {})).toBeNull();

    expect(await exitCode).toBe(0);
    expect(existsSync(home.socketPath)).toBe(false);
    expect(errors).toContain(" stopped\n");
});

test.each(["SIGINT", "SIGTERM"] as const)("%s stops it cleanly", async (signal) => {
    const listeners = process.listenerCount(signal);
    const exitCode = runDaemon(home, {});
    await started();

    process.emit(signal);

    expect(await exitCode).toBe(0);
    expect(existsSync(home.socketPath)).toBe(false);
    expect(process.listenerCount(signal)).toBe(listeners);
});

test("a second daemon on the same directory refuses to start and leaves the first one working", async () => {
    const first = runDaemon(home, {});
    await started();

    expect(await runDaemon(home, {})).toBe(1);

    await vi.waitFor(() => expect(errors).toContain("#1 disconnected"));
    expect(errors).toContain(`tslack: демон не запустился: демон уже запущен на ${home.socketPath}\n`);
    const client = await new DaemonConnector(home, new SystemClock()).connect();
    await client.call("daemon.stop", {});
    expect(await first).toBe(0);
});

test("creates its data directory", async () => {
    const nested = new Home(`${dir.path}/a/b`);

    const exitCode = runDaemon(nested, {});
    await started();
    process.emit("SIGTERM");

    expect(await exitCode).toBe(0);
});

test("a socket file left by a crashed daemon does not prevent the start", async () => {
    writeFileSync(home.socketPath, "");

    const exitCode = runDaemon(home, {});
    await started();
    process.emit("SIGTERM");

    expect(await exitCode).toBe(0);
});

test("reports why it could not start", async () => {
    mkdirSync(home.socketPath);
    writeFileSync(`${home.socketPath}/file`, "");

    expect(await runDaemon(home, {})).toBe(1);

    expect(errors).toMatch(/tslack: демон не запустился: .*daemon\.sock/);
});

test("starts signed in when the session file is there", async () => {
    writeFileSync(
        home.sessionPath,
        '{"credentials":{"token":"xoxc-1","cookie":"xoxd-1","userAgent":null},"team":"Team","user":"ada","expired":false}',
    );

    const exitCode = runDaemon(home, {});
    await started();
    process.emit("SIGTERM");
    await exitCode;

    expect(errors).toContain("auth: signedIn (ada in Team)\n");
    expect(errors).not.toMatch(/xox/);
    expect(readFileSync(home.sessionPath, "utf8")).toContain("xoxc-1");
});
