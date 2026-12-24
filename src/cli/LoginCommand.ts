import { spawn } from "node:child_process";

import type { IDaemonClient } from "../client/DaemonClient.ts";
import { token } from "../di/Container.ts";
import type { LoginResult } from "../protocol/Protocol.ts";
import { InlineSelect, InlineSelectDIToken } from "./InlineSelect.ts";

export class LoginCommand {
    public static dependencies = [InlineSelectDIToken] as const;

    private readonly select: InlineSelect;

    public constructor(select: InlineSelect) {
        this.select = select;
    }

    /** `requested` – способ из аргумента команды, тогда меню не показывается. Возвращает код выхода. */
    public async run(client: IDaemonClient, requested: string | null): Promise<number> {
        const methods = await client.call("auth.methods", {});
        const method =
            requested ??
            (await this.select.choose(
                "Способ входа",
                methods.map(({ id, title }) => ({ value: id, title })),
            ));
        if (method === null) return 1;

        let result = await client.call("auth.login", { method, wait: false, team: null });
        if (result.kind === "openBrowser") {
            process.stdout.write(
                "Открываю Slack в terminal-browser. Войди в воркспейс – дальше всё произойдёт само.\n",
            );
            this.openBrowser(result.url);
            result = await client.call("auth.login", { method, wait: true, team: null });
        }
        if (result.kind === "chooseTeam") {
            const team = await this.select.choose(
                "Воркспейс",
                result.teams.map(({ id, name }) => ({ value: id, title: name })),
            );
            if (team === null) return 1;
            result = await client.call("auth.login", { method, wait: false, team });
        }
        return this.report(result);
    }

    private openBrowser(url: string): void {
        const browser = spawn("terminal-browser", ["open", url, "--split", "right"], { stdio: "ignore" });
        browser.on("error", () => {
            process.stdout.write(`Не получилось открыть панель. Открой сам: terminal-browser open ${url}\n`);
        });
    }

    private report(result: LoginResult): number {
        if (result.kind !== "done") {
            process.stderr.write("tslack: вход не завершён\n");
            return 1;
        }
        process.stdout.write(`Вошёл как ${result.status.user ?? "?"} в ${result.status.team ?? "?"}\n`);
        return 0;
    }
}

export const LoginCommandDIToken = token<LoginCommand>("LoginCommand");
