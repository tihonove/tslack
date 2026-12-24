import { Size } from "@tuidom/core/common/geometryPromitives";
import type { TuiApplication } from "@tuidom/core/dom/tuiApplication";
import { HeadlessCaptureBackend } from "@tuidom/headless-backend/headlessCaptureBackend";
import { attachInspector } from "@tuidom/inspector/attachInspector";
import { waitForIdle } from "@tuidom/inspector/idleWaiter";
import type { InspectorDriver } from "@tuidom/inspector/InspectorDriver";

import type { IWindowHost, WindowScreen } from "../src/ui/WindowHost.ts";

/**
 * Добавляет к окну инспектор `tuidom`. С `terminal` окно остаётся в терминале, а инспектор только показывает
 * дерево. Без него окно живёт в памяти, и инспектор ещё снимает кадры, нажимает клавиши и закрывает окно.
 */
export class InspectorWindowHost implements IWindowHost {
    private readonly port: number;
    private readonly terminal: IWindowHost | null;
    private readonly headless: HeadlessCaptureBackend;

    public constructor(port: number, size: Size, terminal: IWindowHost | null) {
        this.port = port;
        this.terminal = terminal;
        this.headless = new HeadlessCaptureBackend(size);
    }

    public createScreen(): WindowScreen {
        return (
            this.terminal?.createScreen() ?? {
                backend: this.headless,
                hyperlinks: false,
                graphics: null,
                copy: () => undefined,
            }
        );
    }

    public onStarted(app: TuiApplication): void {
        void this.attach(app);
    }

    private async attach(app: TuiApplication): Promise<void> {
        const { port } = await attachInspector(
            app,
            { port: this.port },
            this.terminal === null ? this.driver(app) : undefined,
        );
        if (this.terminal === null) process.stdout.write(`Инспектор: ws://127.0.0.1:${port}\n`);
    }

    private driver(app: TuiApplication): InspectorDriver {
        const { headless } = this;
        return {
            sendKey: (name) => headless.sendKey(name),
            sendText: (text) => headless.sendPaste(text),
            // В протоколе клетки считаются с нуля, в последовательностях терминала – с единицы.
            sendMouse: (params) => headless.sendMouse({ ...params, x: params.x + 1, y: params.y + 1 }),
            resize: (cols, rows) => headless.resize(new Size(cols, rows)),
            captureFrame: async () => {
                // Отложенный кадр рисуется в `setImmediate`.
                await new Promise((resolve) => setImmediate(resolve));
                return headless.captureFrame();
            },
            waitForIdle: (params) =>
                waitForIdle(
                    { frameCount: () => app.frameCount, isRenderScheduled: () => app.isRenderScheduled },
                    params,
                ),
            // После ответа клиенту.
            shutdown: () => void setImmediate(() => headless.sendKey("Ctrl+C")),
        };
    }
}
