import { Home } from "../common/Home.ts";

import { killByEnvironment } from "./ProcessSweep.ts";
import { TempDir } from "./TempDir.ts";

/** Временный каталог данных. Уносит с собой и фонового демона, если тот ещё работает. */
export class TestHome extends Home implements Disposable {
    private readonly temp: TempDir;

    public constructor() {
        const temp = new TempDir();
        super(temp.path);
        this.temp = temp;
    }

    public [Symbol.dispose](): void {
        killByEnvironment("TSLACK_HOME", this.dir);
        this.temp[Symbol.dispose]();
    }
}
