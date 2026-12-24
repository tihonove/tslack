import { Size } from "@tuidom/core/common/geometryPromitives";
import type { TuiApplication } from "@tuidom/core/dom/tuiApplication";
import { MockTerminalBackend } from "@tuidom/testing/mockTerminalBackend";

import type { IWindowHost } from "../ui/WindowHost.ts";

/** Окно на экране в памяти. */
export class TestWindowHost implements IWindowHost {
    public readonly backend = new MockTerminalBackend(new Size(60, 12));
    public app: TuiApplication | null = null;

    public createBackend(): MockTerminalBackend {
        return this.backend;
    }

    public onStarted(app: TuiApplication): void {
        this.app = app;
    }
}
