import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

/**
 * Временный каталог; удаляет его тот, кто создал. Имя короткое: путь к сокету ограничен 108 байтами.
 * Место задаёт `TSLACK_TEST_TMP`, а не `TMPDIR`: его glibc вырезает у node, которому выданы capabilities.
 */
export class TempDir implements Disposable {
    public readonly path = mkdtempSync(join(process.env["TSLACK_TEST_TMP"] ?? tmpdir(), "tslack-"));

    public [Symbol.dispose](): void {
        rmSync(this.path, { recursive: true, force: true });
    }
}
