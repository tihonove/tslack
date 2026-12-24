import { token } from "../di/Container.ts";

/** Потоки процесса. В тестах подменяются: у прогона нет терминала, а вывод нужно сверить. */
export interface ITerminal {
    readonly stdin: NodeJS.ReadStream;
    readonly stdout: NodeJS.WriteStream;
    readonly stderr: NodeJS.WriteStream;
}

export const TerminalDIToken = token<ITerminal>("Terminal");
