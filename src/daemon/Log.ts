import { token } from "../di/Container.ts";

/** Лог демона. Токены и куку сюда не передавать: только имена методов, коды и тексты ошибок. */
export class Log {
    public static dependencies = [] as const;

    public write(message: string): void {
        process.stderr.write(`${new Date().toISOString()} ${message}\n`);
    }
}

export const LogDIToken = token<Log>("Log");
