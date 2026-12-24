import { existsSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname } from "node:path";

import { afterEach, expect, test, vi } from "vitest";

import { TempDir } from "./TempDir.ts";

afterEach(() => {
    vi.unstubAllEnvs();
});

test("lives in the system directory or in the one given for the whole run, and goes away on dispose", () => {
    vi.stubEnv("TSLACK_TEST_TMP", undefined);
    using outer = new TempDir();
    vi.stubEnv("TSLACK_TEST_TMP", outer.path);
    const inner = new TempDir();

    expect(dirname(outer.path)).toBe(tmpdir());
    expect(dirname(inner.path)).toBe(outer.path);
    inner[Symbol.dispose]();
    expect(existsSync(inner.path)).toBe(false);
});
