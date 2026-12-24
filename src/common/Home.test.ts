import { statSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";

import { expect, test } from "vitest";

import { TempDir } from "../testing/TempDir.ts";

import { Home } from "./Home.ts";

test("the data directory is ~/.tslack unless TSLACK_HOME says otherwise", () => {
    expect(Home.fromEnvironment({}).dir).toBe(join(homedir(), ".tslack"));
    expect(Home.fromEnvironment({ TSLACK_HOME: "/data/slack" }).dir).toBe("/data/slack");
});

test("a relative directory is resolved once, so later cwd changes do not matter", () => {
    expect(new Home("some/dir").dir).toBe(join(process.cwd(), "some/dir"));
});

test("files live in the data directory", () => {
    const home = new Home("/data");

    expect([home.socketPath, home.sessionPath, home.logPath]).toEqual([
        "/data/daemon.sock",
        "/data/session.json",
        "/data/daemon.log",
    ]);
});

test("ensure creates the directory for the owner only and may be repeated", () => {
    using dir = new TempDir();
    const home = new Home(join(dir.path, "nested", "home"));

    home.ensure();
    home.ensure();

    expect(statSync(home.dir).mode & 0o777).toBe(0o700);
});
