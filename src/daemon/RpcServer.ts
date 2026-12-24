import { chmodSync, rmSync } from "node:fs";
import { connect, createServer, type Server, type Socket } from "node:net";

import { token } from "../di/Container.ts";
import { JsonLines } from "../protocol/JsonLines.ts";
import { type Events, type Frame, type Methods, RpcError } from "../protocol/Protocol.ts";
import { Log, LogDIToken } from "./Log.ts";

export type RpcHandler<M extends keyof Methods> = (
    params: Methods[M]["params"],
    connection: RpcConnection,
) => Methods[M]["result"] | Promise<Methods[M]["result"]>;

export class RpcConnection {
    /** Темы, события которых получает это соединение. */
    public readonly topics = new Set<string>();
    private readonly socket: Socket;
    private readonly lines: JsonLines;

    public constructor(socket: Socket, onFrame: (frame: Frame, connection: RpcConnection) => void) {
        this.socket = socket;
        this.lines = new JsonLines(socket, (frame) => {
            onFrame(frame, this);
        });
    }

    public get closed(): boolean {
        return this.socket.destroyed;
    }

    public send(frame: Frame): void {
        this.lines.send(frame);
    }

    public destroy(): void {
        this.socket.destroy();
    }
}

export class RpcServer {
    public static dependencies = [LogDIToken] as const;

    private readonly log: Log;
    private readonly handlers = new Map<string, (params: never, connection: RpcConnection) => unknown>();
    private readonly connections = new Set<RpcConnection>();
    private server: Server | null = null;
    private socketPath: string | null = null;

    public constructor(log: Log) {
        this.log = log;
    }

    public handle<M extends keyof Methods>(method: M, handler: RpcHandler<M>): void {
        this.handlers.set(method, handler);
    }

    /** Без темы событие получают все соединения, с темой – только подписанные на неё. */
    public emit<E extends keyof Events>(event: E, params: Events[E], topic: string | null): void {
        for (const connection of this.connections) {
            if (topic === null || connection.topics.has(topic)) {
                connection.send({ event, params });
            }
        }
    }

    public async listen(socketPath: string): Promise<void> {
        const server = createServer((socket) => {
            this.accept(socket);
        });
        try {
            await this.bind(server, socketPath);
        } catch (error) {
            if ((error as NodeJS.ErrnoException).code !== "EADDRINUSE") throw error;
            if (await this.isAlive(socketPath)) throw new Error(`демон уже запущен на ${socketPath}`);
            // Файл сокета остался от упавшего демона.
            rmSync(socketPath, { force: true });
            await this.bind(server, socketPath);
        }
        chmodSync(socketPath, 0o600);
        this.server = server;
        this.socketPath = socketPath;
    }

    public async close(): Promise<void> {
        const server = this.server;
        if (server === null) return;
        this.server = null;
        const closed = new Promise<void>((resolve) => server.close(() => resolve()));
        for (const connection of this.connections) {
            connection.destroy();
        }
        await closed;
        if (this.socketPath !== null) rmSync(this.socketPath, { force: true });
    }

    private bind(server: Server, socketPath: string): Promise<void> {
        return new Promise<void>((resolve, reject) => {
            server.once("error", reject);
            server.listen(socketPath, () => {
                server.off("error", reject);
                resolve();
            });
        });
    }

    private isAlive(socketPath: string): Promise<boolean> {
        return new Promise<boolean>((resolve) => {
            const probe = connect(socketPath);
            probe.once("connect", () => {
                probe.destroy();
                resolve(true);
            });
            probe.once("error", () => resolve(false));
        });
    }

    private accept(socket: Socket): void {
        const connection = new RpcConnection(socket, (frame, from) => {
            void this.dispatch(frame, from);
        });
        this.connections.add(connection);
        socket.on("error", () => undefined);
        socket.on("close", () => this.connections.delete(connection));
    }

    private async dispatch(frame: Frame, connection: RpcConnection): Promise<void> {
        if (!("method" in frame)) return;
        const { id, method } = frame;
        try {
            const handler = this.handlers.get(method);
            if (handler === undefined) throw new RpcError("unknown_method", `Демон не знает метод ${method}`);
            const result = await handler(frame.params as never, connection);
            connection.send({ id, result });
        } catch (error) {
            const code = error instanceof RpcError ? error.code : "internal";
            const message = error instanceof Error ? error.message : String(error);
            this.log.write(`${method} failed: ${code}: ${message}`);
            connection.send({ id, error: { code, message } });
        }
    }
}

export const RpcServerDIToken = token<RpcServer>("RpcServer");
