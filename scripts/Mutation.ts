/**
 * Мутационный прогон по изменённым строкам `src`:
 *
 *   npm run test:mutation                  всё, что изменилось относительно origin/main
 *   npm run test:mutation -- <коммит>      относительно другого места
 *   npm run test:mutation -- --all         весь код, несколько минут
 *
 * Незакоммиченное учитывается, новые файлы – после `git add`.
 */
import { execFileSync, spawnSync } from "node:child_process";
import { randomUUID } from "node:crypto";

import { killByEnvironment } from "../src/testing/ProcessSweep.ts";
import { TempDir } from "../src/testing/TempDir.ts";

import { changedLines } from "./ChangedLines.ts";

const [argument = "origin/main"] = process.argv.slice(2);
const all = argument === "--all";
const base = all ? "HEAD" : argument;

function git(...args: string[]): string {
    return execFileSync("git", args, { encoding: "utf8", maxBuffer: 1 << 28 });
}

// Те же файлы, что в `mutate` из stryker.config.json: ключ `--mutate` заменяет его целиком.
const files = ["src/*.ts", ":!src/*.test.ts", ":!src/testing/*", ":!src/*/Main.ts"];
const ranges = changedLines(
    git(
        "diff",
        "--unified=0",
        "--no-ext-diff",
        "--src-prefix=a/",
        "--dst-prefix=b/",
        git("merge-base", base, "HEAD").trim(),
        "--",
        ...files,
    ),
);
if (!all && ranges.length === 0) {
    process.stdout.write(`Код в src относительно ${base} не менялся, проверять нечего\n`);
    process.exit(0);
}
// Прогон, зависший на мутанте, Stryker убивает: ни демона, ни каталог за собой тест убрать уже не успевает.
using temp = new TempDir();
const run = randomUUID();
const { status } = spawnSync("npx", ["stryker", "run", ...(all ? [] : ["--mutate", ranges.join(",")])], {
    stdio: "inherit",
    env: { ...process.env, TSLACK_TEST_RUN: run, TSLACK_TEST_TMP: temp.path },
});
killByEnvironment("TSLACK_TEST_RUN", run);
process.exitCode = status ?? 1;
