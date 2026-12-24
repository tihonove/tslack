import type { ITerminalBackend } from "@tuidom/core/backend/iTerminalBackend";
import type { TuiApplication } from "@tuidom/core/dom/tuiApplication";
import { NodeTerminalBackend } from "@tuidom/terminal-backend/nodeTerminalBackend";

import { type ITerminal, TerminalDIToken } from "../common/Terminal.ts";
import { token } from "../di/Container.ts";
import { RpcError } from "../protocol/Protocol.ts";

/** Где живёт окно: терминал пользователя, а в тестах и под инспектором – экран в памяти. */
export interface IWindowHost {
    /** `RpcError` с кодом `no_terminal`, если рисовать негде. */
    createBackend(): ITerminalBackend;
    /** Окно запущено и рисует. */
    onStarted(app: TuiApplication): void;
}

export class TerminalWindowHost implements IWindowHost {
    public static dependencies = [TerminalDIToken] as const;

    private readonly terminal: ITerminal;

    public constructor(terminal: ITerminal) {
        this.terminal = terminal;
    }

    public createBackend(): ITerminalBackend {
        const { stdin, stdout } = this.terminal;
        if (!stdin.isTTY || !stdout.isTTY) throw new RpcError("no_terminal", "Окну нужен терминал");
        return new NodeTerminalBackend(stdin, stdout);
    }

    public onStarted(): void {
        // Терминал уже показывает окно.
    }
}

export const WindowHostDIToken = token<IWindowHost>("WindowHost");
