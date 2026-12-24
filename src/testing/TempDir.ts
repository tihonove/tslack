import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

/** Временный каталог; удаляет его тот, кто создал. Имя короткое: путь к сокету ограничен 108 байтами. */
export class TempDir implements Disposable {
    public readonly path = mkdtempSync(join(tmpdir(), "tslack-"));

    public [Symbol.dispose](): void {
        rmSync(this.path, { recursive: true, force: true });
    }
}
