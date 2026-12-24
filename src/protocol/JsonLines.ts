import type { Socket } from "node:net";

import type { Frame } from "./Protocol.ts";

/** Кадры протокола поверх сокета: одна строка – один JSON. */
export class JsonLines {
    private readonly socket: Socket;
    private buffer = "";

    public constructor(socket: Socket, onFrame: (frame: Frame) => void) {
        this.socket = socket;
        socket.setEncoding("utf8");
        socket.on("data", (chunk: string) => {
            this.buffer += chunk;
            let end = this.buffer.indexOf("\n");
            while (end !== -1) {
                const line = this.buffer.slice(0, end);
                this.buffer = this.buffer.slice(end + 1);
                let frame: Frame;
                try {
                    frame = JSON.parse(line) as Frame;
                } catch {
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
