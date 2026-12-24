import { type ITerminal, TerminalDIToken } from "../common/Terminal.ts";
import { token } from "../di/Container.ts";
import { RpcError } from "../protocol/Protocol.ts";

export interface SelectOption<T> {
    readonly value: T;
    readonly title: string;
}

/** Выбор одного варианта прямо в потоке терминала, без перехода на весь экран. */
export class InlineSelect {
    public static dependencies = [TerminalDIToken] as const;

    private readonly terminal: ITerminal;

    public constructor(terminal: ITerminal) {
        this.terminal = terminal;
    }

    /** `null` – пользователь отказался (Esc, q, Ctrl+C) или выбирать не из чего. */
    public async choose<T>(title: string, options: readonly SelectOption<T>[]): Promise<T | null> {
        const { stdin, stdout } = this.terminal;
        if (options.length === 0) return null;
        if (!stdin.isTTY || !stdout.isTTY) {
            throw new RpcError("no_terminal", `«${title}»: для выбора нужен терминал`);
        }

        let cursor = 0;
        const draw = (first: boolean): void => {
            if (!first) stdout.write(`\x1b[${options.length}A`);
            for (const [index, option] of options.entries()) {
                const line = index === cursor ? `\x1b[36m❯ ${option.title}\x1b[0m` : `  ${option.title}`;
                stdout.write(`\r\x1b[2K${line}\n`);
            }
        };

        stdout.write(`\x1b[1m${title}\x1b[0m  \x1b[2m↑↓ выбрать · Enter подтвердить · Esc отмена\x1b[0m\n\x1b[?25l`);
        draw(true);
        stdin.setRawMode(true);
        stdin.resume();
        try {
            const chosen = await new Promise<number | null>((resolve) => {
                const onData = (data: Buffer): void => {
                    const key = data.toString("utf8");
                    if (key === "\r" || key === "\n") {
                        finish(cursor);
                        return;
                    }
                    if (key === "\x1b" || key === "\x03" || key === "q") {
                        finish(null);
                        return;
                    }
                    if (key === "\x1b[A" || key === "k") cursor = (cursor + options.length - 1) % options.length;
                    if (key === "\x1b[B" || key === "j") cursor = (cursor + 1) % options.length;
                    draw(false);
                };
                const finish = (result: number | null): void => {
                    stdin.off("data", onData);
                    resolve(result);
                };
                stdin.on("data", onData);
            });
            // Меню сворачивается в одну строку с ответом.
            stdout.write(`\x1b[${options.length + 1}A\x1b[J`);
            const option = options[chosen ?? -1];
            stdout.write(`\x1b[1m${title}:\x1b[0m ${option?.title ?? "отменено"}\n`);
            return option?.value ?? null;
        } finally {
            stdin.setRawMode(false);
            stdin.pause();
            stdout.write("\x1b[?25h");
        }
    }
}

export const InlineSelectDIToken = token<InlineSelect>("InlineSelect");
