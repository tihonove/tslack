/** Диапазоны добавленных и изменённых строк из `git diff --unified=0` в виде `файл:с-по` – так их понимает Stryker. */
export function changedLines(diff: string): string[] {
    const ranges: string[] = [];
    let file: string | null = null;
    for (const line of diff.split("\n")) {
        if (line.startsWith("+++ ")) file = line.startsWith("+++ b/") ? line.slice("+++ b/".length) : null;
        const hunk = /^@@ -\S+ \+(\d+)(?:,(\d+))? @@/.exec(line);
        if (hunk === null || file === null) continue;
        const start = Number(hunk[1]);
        const count = Number(hunk[2] ?? 1);
        // Ноль строк – в этом месте только удаляли.
        if (count > 0) ranges.push(`${file}:${start}-${start + count - 1}`);
    }
    return ranges;
}
