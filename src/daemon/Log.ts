import { ClockDIToken, type IClock } from "../common/Clock.ts";
import { type ITerminal, TerminalDIToken } from "../common/Terminal.ts";
import { token } from "../di/Container.ts";

/** Лог демона. Токены и куку сюда не передавать: только имена методов, коды и тексты ошибок. */
export class Log {
    public static dependencies = [TerminalDIToken, ClockDIToken] as const;

    private readonly terminal: ITerminal;
    private readonly clock: IClock;

    public constructor(terminal: ITerminal, clock: IClock) {
        this.terminal = terminal;
        this.clock = clock;
    }

    public write(message: string): void {
        const { stderr } = this.terminal;
        const now = new Date(this.clock.now());
        // В терминале хватает местного времени; в файле фонового демона нужна и дата.
        const stamp = stderr.isTTY
            ? `${now.toLocaleTimeString("ru-RU")}.${String(now.getMilliseconds()).padStart(3, "0")}`
            : now.toISOString();
        stderr.write(`${stamp} ${message}\n`);
    }
}

export const LogDIToken = token<Log>("Log");
