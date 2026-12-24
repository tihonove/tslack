import { mkdirSync } from "node:fs";
import { homedir } from "node:os";
import { join, resolve } from "node:path";

import { token } from "../di/Container.ts";

/** Каталог данных демона: сокет, файл сессии, лог. */
export class Home {
    public readonly dir: string;

    public constructor(dir: string) {
        this.dir = resolve(dir);
    }

    public static fromEnvironment(env: NodeJS.ProcessEnv): Home {
        return new Home(env["TSLACK_HOME"] ?? join(homedir(), ".tslack"));
    }

    public get socketPath(): string {
        return join(this.dir, "daemon.sock");
    }

    public get sessionPath(): string {
        return join(this.dir, "session.json");
    }

    public get logPath(): string {
        return join(this.dir, "daemon.log");
    }

    public ensure(): void {
        mkdirSync(this.dir, { recursive: true, mode: 0o700 });
    }
}

export const HomeDIToken = token<Home>("Home");
