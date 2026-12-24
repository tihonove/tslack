import type { Socket } from "node:net";

import type { Frame } from "./Protocol.ts";

/** Кадры протокола поверх сокета: одна строка – один JSON. */
export class JsonLines {
    private readonly socket: Socket;
    private buffer = "";

    public constructor(socket: Socket, onFrame: (frame: Frame) => void) {
        this.socket = socket;
        // Stryker disable next-line StringLiteral: пустая кодировка для Node – тоже utf8
        socket.setEncoding("utf8");
        socket.on("data", (chunk: string) => {
            this.buffer += chunk;
            let end = this.buffer.indexOf("\n");
            while (end !== -1) {
                const line = this.buffer.slice(0, end);
                this.buffer = this.buffer.slice(end + 1);
                const frame = parseFrame(line);
                if (frame === null) {
                    socket.destroy();
                    return;
                }
                onFrame(frame);
                end = this.buffer.indexOf("\n");
            }
        });
    }

    public send(frame: Frame): void {
        if (this.socket.writable) {
            this.socket.write(JSON.stringify(frame) + "\n");
        }
    }
}

/** `null` – строка не похожа на кадр: на другом конце не наш протокол. */
function parseFrame(line: string): Frame | null {
    try {
        const value: unknown = JSON.parse(line);
        return typeof value === "object" ? (value as Frame | null) : null;
    } catch {
        return null;
    }
}
