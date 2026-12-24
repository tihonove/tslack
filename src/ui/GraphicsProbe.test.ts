import { chmodSync, writeFileSync } from "node:fs";
import { join } from "node:path";

import { expect, test } from "vitest";

import { createCliContainer } from "../cli/CliModule.ts";
import { Home } from "../common/Home.ts";
import { TempDir } from "../testing/TempDir.ts";

import { GraphicsProbe, GraphicsProbeDIToken } from "./GraphicsProbe.ts";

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
    writeFileSync(
        tmux,
        `#!/bin/sh\n[ "$*" = "display-message -p -t %7 #{client_termname} #{allow-passthrough}" ] && echo "${answer}"\n`,
    );
    chmodSync(tmux, 0o755);
    const env = { TERM: "tmux-256color", TMUX: "/tmp/tmux", TMUX_PANE: "%7", PATH: dir.path };

    expect(new GraphicsProbe(env).isKitty()).toBe(expected);
});

test("outside a known pane tmux picks the client itself", () => {
    using dir = new TempDir();
    const tmux = join(dir.path, "tmux");
    writeFileSync(tmux, '#!/bin/sh\n[ "$4" = "" ] && echo "xterm-kitty on"\n');
    chmodSync(tmux, 0o755);

    expect(new GraphicsProbe({ TMUX: "/tmp/tmux", PATH: dir.path }).isKitty()).toBe(true);
});

test("the command line asks the environment of the process", () => {
    expect(createCliContainer(new Home("/nonexistent")).get(GraphicsProbeDIToken)).toBeInstanceOf(GraphicsProbe);
});
