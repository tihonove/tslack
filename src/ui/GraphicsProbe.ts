import { execFileSync } from "node:child_process";

import { token } from "../di/Container.ts";

/** Умеет ли терминал графику Kitty с символами-заполнителями. */
export interface IGraphicsProbe {
    isKitty(): boolean;
}

const TERMINALS = new Set(["xterm-kitty", "xterm-ghostty"]);

/**
 * Спрашивает окружение, а не терминал: ответ терминала на запрос о графике tmux до программы не доносит.
 * `TSLACK_GRAPHICS=kitty|blocks` решает за него.
 */
export class GraphicsProbe implements IGraphicsProbe {
    private readonly env: NodeJS.ProcessEnv;

    public constructor(env: NodeJS.ProcessEnv) {
        this.env = env;
    }

    public isKitty(): boolean {
        const { TSLACK_GRAPHICS: forced, TMUX: tmux, TERM: term } = this.env;
        if (forced !== undefined) return forced === "kitty";
        if (!tmux) return TERMINALS.has(String(term));
        const [client, passthrough] = this.askTmux().split(" ");
        return TERMINALS.has(String(client)) && (passthrough === "on" || passthrough === "all");
    }

    /** Терминал, из которого подключён tmux, и пропускает ли tmux к нему графику. */
    private askTmux(): string {
        const target = this.env["TMUX_PANE"] ?? "";
        const format = "#{client_termname} #{allow-passthrough}";
        try {
            return execFileSync("tmux", ["display-message", "-p", "-t", target, format], {
                env: this.env,
                encoding: "utf8",
                // Stryker disable next-line ArrayDeclaration,StringLiteral: чтобы ошибка tmux не попала на экран
                stdio: ["ignore", "pipe", "ignore"],
                timeout: 1000,
            }).trim();
        } catch {
            // Stryker disable next-line StringLiteral: терминала с таким именем нет
            return "";
        }
    }
}

export const GraphicsProbeDIToken = token<IGraphicsProbe>("GraphicsProbe");
