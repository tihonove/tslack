import { chmodSync, writeFileSync } from "node:fs";
import { join } from "node:path";

import { expect, test } from "vitest";

import { TempDir } from "../testing/TempDir.ts";

import { GraphicsProbe } from "./GraphicsProbe.ts";

test.each([
    [{ TERM: "xterm-kitty" }, true],
    [{ TERM: "xterm-ghostty" }, true],
    [{ TERM: "xterm-256color" }, false],
    [{}, false],
    [{ TERM: "xterm-kitty", TSLACK_GRAPHICS: "blocks" }, false],
    [{ TERM: "dumb", TSLACK_GRAPHICS: "kitty" }, true],
    // Терминал снаружи неизвестен: команды `tmux` нет.
    [{ TERM: "xterm-kitty", TMUX: "/tmp/tmux", PATH: "/nonexistent" }, false],
])("%j: %s", (env, expected) => {
    expect(new GraphicsProbe(env).isKitty()).toBe(expected);
});

test.each([
    ["xterm-kitty on", true],
    ["xterm-kitty all", true],
    ["xterm-kitty off", false],
    ["xterm-256color on", false],
    ["", false],
])("inside tmux asks it about the outer terminal: %j", (answer, expected) => {
    using dir = new TempDir();
    const tmux = join(dir.path, "tmux");
    writeFileSync(tmux, `#!/bin/sh\n[ "$1 $2 $3 $4" = "display-message -p -t %7" ] && echo "${answer}"\n`);
    chmodSync(tmux, 0o755);
    const env = { TERM: "tmux-256color", TMUX: "/tmp/tmux", TMUX_PANE: "%7", PATH: dir.path };

    expect(new GraphicsProbe(env).isKitty()).toBe(expected);
});
