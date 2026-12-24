import type { ITerminalBackend } from "@tuidom/core/backend/iTerminalBackend";
import type { TuiApplication } from "@tuidom/core/dom/tuiApplication";
import { NodeTerminalBackend } from "@tuidom/terminal-backend/nodeTerminalBackend";

import { type ITerminal, TerminalDIToken } from "../common/Terminal.ts";
import { token } from "../di/Container.ts";
import { RpcError } from "../protocol/Protocol.ts";

import { GraphicsProbeDIToken, type IGraphicsProbe } from "./GraphicsProbe.ts";
import { type IGraphics, KittyGraphics, randomImageId } from "./KittyGraphics.ts";

export interface WindowScreen {
    readonly backend: ITerminalBackend;
    /** Терминал понимает ссылки OSC 8. */
    readonly hyperlinks: boolean;
    /** `null` – картинки рисуются полублоками. */
    readonly graphics: IGraphics | null;
    /** Кладёт текст в буфер обмена. */
    copy(text: string): void;
}

/** Где живёт окно: терминал пользователя, а в тестах и под инспектором – экран в памяти. */
export interface IWindowHost {
    /** `RpcError` с кодом `no_terminal`, если рисовать негде. */
    createScreen(): WindowScreen;
    /** Окно запущено и рисует. */
    onStarted(app: TuiApplication): void;
}

export class TerminalWindowHost implements IWindowHost {
    public static dependencies = [TerminalDIToken, GraphicsProbeDIToken] as const;

    private readonly terminal: ITerminal;
    private readonly probe: IGraphicsProbe;

    public constructor(terminal: ITerminal, probe: IGraphicsProbe) {
        this.terminal = terminal;
        this.probe = probe;
    }

    public createScreen(): WindowScreen {
        const { stdin, stdout } = this.terminal;
        if (!stdin.isTTY || !stdout.isTTY) throw new RpcError("no_terminal", "Окну нужен терминал");
        const backend = new NodeTerminalBackend(stdin, stdout);
        return {
            backend,
            hyperlinks: true,
            graphics: this.probe.isKitty() ? new KittyGraphics(backend, randomImageId()) : null,
            // OSC 52: доходит до своей машины и через ssh.
            copy: (text) => backend.writeOscSequence(`\x1b]52;c;${Buffer.from(text).toString("base64")}\x07`),
        };
    }

    public onStarted(): void {
        // Терминал уже показывает окно.
    }
}

export const WindowHostDIToken = token<IWindowHost>("WindowHost");
