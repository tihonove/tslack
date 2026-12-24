import xterm from "@xterm/headless";
import { type IPty, spawn } from "node-pty";
import { vi } from "vitest";

/** Программа в настоящем псевдотерминале; её вывод разбирает эмулятор терминала. */
export class PtyTerminal implements Disposable {
    /** Код выхода программы. */
    public readonly exited: Promise<number>;
    private readonly pty: IPty;
    private readonly screenBuffer = new xterm.Terminal({ cols: 100, rows: 16, allowProposedApi: true });

    public constructor(file: string, args: readonly string[], cwd: string, env: Record<string, string>) {
        const { cols, rows } = this.screenBuffer;
        this.pty = spawn(file, [...args], { name: "xterm-256color", cols, rows, cwd, env });
        this.pty.onData((data) => this.screenBuffer.write(data));
        // Терминал сам отвечает на запросы программы о своих возможностях.
        this.screenBuffer.onData((data) => this.pty.write(data));
        this.exited = new Promise((resolve) => this.pty.onExit(({ exitCode }) => resolve(exitCode)));
    }

    /** Видимый экран построчно, без пробелов справа. */
    public get screen(): string[] {
        const buffer = this.screenBuffer.buffer.active;
        return Array.from({ length: this.screenBuffer.rows }, (_, row) =>
            (buffer.getLine(buffer.viewportY + row)?.translateToString(true) ?? "").trimEnd(),
        );
    }

    /** Программа заняла весь экран (alternate screen). */
    public get isFullScreen(): boolean {
        return this.screenBuffer.buffer.active.type === "alternate";
    }

    public type(keys: string): void {
        this.pty.write(keys);
    }

    /** Ждёт текста на экране; не дождался – показывает, что там было. */
    public async shows(text: string): Promise<void> {
        await vi.waitFor(
            () => {
                const screen = this.screen.join("\n");
                if (!screen.includes(text)) throw new Error(`На экране нет «${text}»:\n${screen}`);
            },
            { timeout: 10_000, interval: 20 },
        );
    }

    public [Symbol.dispose](): void {
        try {
            this.pty.kill("SIGKILL");
        } catch {
            // Программа уже вышла.
        }
        this.screenBuffer.dispose();
    }
}
