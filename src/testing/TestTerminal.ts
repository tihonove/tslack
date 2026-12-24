import { PassThrough } from "node:stream";
import { ReadStream, WriteStream } from "node:tty";

import type { ITerminal } from "../common/Terminal.ts";

export interface TestTerminalOptions {
    readonly tty: boolean;
}

/** Потоки в памяти: ввод подаёт `type`, вывод собирается в `output` и `errors`. */
export class TestTerminal implements ITerminal {
    public readonly stdin: ReadStream;
    public readonly stdout: WriteStream;
    public readonly stderr: WriteStream;
    /** История `setRawMode`. */
    public readonly rawModes: boolean[] = [];
    public output = "";
    public errors = "";
    private readonly input = new PassThrough();

    public constructor(options: TestTerminalOptions) {
        const { tty } = options;
        this.stdin = Object.assign(this.input as unknown as ReadStream, {
            isTTY: tty,
            setRawMode: (enabled: boolean) => {
                this.rawModes.push(enabled);
                return this.stdin;
            },
        });
        this.stdout = this.sink(tty, (text) => (this.output += text));
        this.stderr = this.sink(tty, (text) => (this.errors += text));
    }

    /** Одна порция ввода – как терминал отдаёт одно нажатие. */
    public type(keys: string): void {
        this.input.write(keys);
    }

    private sink(tty: boolean, collect: (text: string) => void): WriteStream {
        const stream = new PassThrough();
        stream.on("data", (chunk: Buffer) => collect(chunk.toString("utf8")));
        return Object.assign(stream as unknown as WriteStream, { isTTY: tty, columns: 60, rows: 12 });
    }
}
