import { token } from "../di/Container.ts";

/** Лог демона. Токены и куку сюда не передавать: только имена методов, коды и тексты ошибок. */
export class Log {
    public static dependencies = [] as const;

    public write(message: string): void {
        const now = new Date();
        // В терминале хватает местного времени; в файле фонового демона нужна и дата.
        const stamp = process.stderr.isTTY
            ? `${now.toLocaleTimeString("ru-RU")}.${String(now.getMilliseconds()).padStart(3, "0")}`
            : now.toISOString();
        process.stderr.write(`${stamp} ${message}\n`);
    }
}

export const LogDIToken = token<Log>("Log");
