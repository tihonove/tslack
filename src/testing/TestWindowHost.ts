import { Size } from "@tuidom/core/common/geometryPromitives";
import type { TuiApplication } from "@tuidom/core/dom/tuiApplication";
import { MockTerminalBackend } from "@tuidom/testing/mockTerminalBackend";

import type { IWindowHost, WindowScreen } from "../ui/WindowHost.ts";

/** Окно на экране в памяти. */
export class TestWindowHost implements IWindowHost {
    public readonly backend = new MockTerminalBackend(new Size(60, 12));
    public app: TuiApplication | null = null;

    /** Что окно положило в буфер обмена. */
    public readonly copied: string[] = [];

    public createScreen(): WindowScreen {
        const { backend, copied } = this;
        return { backend, hyperlinks: false, graphics: null, copy: (text) => void copied.push(text) };
    }

    public onStarted(app: TuiApplication): void {
        this.app = app;
    }
}
