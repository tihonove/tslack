import { chmodSync, readFileSync, rmSync, writeFileSync } from "node:fs";

import { Home, HomeDIToken } from "../../common/Home.ts";
import { token } from "../../di/Container.ts";
import type { SlackCredentials } from "../slack/SlackApi.ts";

export interface Session {
    readonly credentials: SlackCredentials;
    readonly team: string;
    readonly user: string;
    /** Slack перестал принимать токен. */
    readonly expired: boolean;
}

/** Единственное место, где сессия лежит на диске. */
export class SessionStore {
    public static dependencies = [HomeDIToken] as const;

    private readonly home: Home;

    public constructor(home: Home) {
        this.home = home;
    }

    public load(): Session | null {
        try {
            return JSON.parse(readFileSync(this.home.sessionPath, "utf8")) as Session;
        } catch {
            return null;
        }
    }

    public save(session: Session): void {
        // Stryker disable next-line ObjectLiteral: без `mode` файл читаем всем лишь до `chmodSync`
        writeFileSync(this.home.sessionPath, JSON.stringify(session), { mode: 0o600 });
        // `mode` действует только при создании файла.
        chmodSync(this.home.sessionPath, 0o600);
    }

    public clear(): void {
        rmSync(this.home.sessionPath, { force: true });
    }
}

export const SessionStoreDIToken = token<SessionStore>("SessionStore");
