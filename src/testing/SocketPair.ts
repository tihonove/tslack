import { connect, createServer, type Socket } from "node:net";
import { join } from "node:path";

import { TempDir } from "./TempDir.ts";

/** Два конца одного unix-сокета: `near` – у проверяемого кода, `far` – у теста. */
export class SocketPair implements Disposable {
    public readonly near: Socket;
    public readonly far: Socket;

    private constructor(near: Socket, far: Socket) {
        this.near = near;
        this.far = far;
    }

    public static async open(): Promise<SocketPair> {
        using dir = new TempDir();
        const server = createServer();
        const path = join(dir.path, "s");
        await new Promise<void>((resolve) => server.listen(path, resolve));
        const accepted = new Promise<Socket>((resolve) => server.once("connection", resolve));
        const near = connect(path);
        const far = await accepted;
        server.close();
        return new SocketPair(near, far);
    }

    public [Symbol.dispose](): void {
        this.near.destroy();
        this.far.destroy();
    }
}
