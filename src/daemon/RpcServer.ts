import { once } from "node:events";
import { chmodSync, rmSync } from "node:fs";
import { connect, createServer, type Server, type Socket } from "node:net";

import { ClockDIToken, type IClock } from "../common/Clock.ts";
import { errorMessage } from "../common/ErrorMessage.ts";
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
    public readonly id: number;
    private readonly socket: Socket;
    private readonly lines: JsonLines;

    public constructor(id: number, socket: Socket, onFrame: (frame: Frame, connection: RpcConnection) => void) {
        this.id = id;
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
    public static dependencies = [LogDIToken, ClockDIToken] as const;

    private readonly log: Log;
    private readonly clock: IClock;
    private readonly handlers = new Map<string, (params: never, connection: RpcConnection) => unknown>();
    private readonly connections = new Set<RpcConnection>();
    private listening: { readonly server: Server; readonly socketPath: string } | null = null;
    private nextConnectionId = 1;

    public constructor(log: Log, clock: IClock) {
        this.log = log;
        this.clock = clock;
    }

    public handle<M extends keyof Methods>(method: M, handler: RpcHandler<M>): void {
        this.handlers.set(method, handler);
    }

    /** Без темы событие получают все соединения, с темой – только подписанные на неё. */
    public emit<E extends keyof Events>(event: E, params: Events[E], topic: string | null): void {
        const receivers = [...this.connections].filter((connection) => topic === null || connection.topics.has(topic));
        for (const connection of receivers) {
            connection.send({ event, params });
        }
        this.log.write(`event ${event} → ${receivers.map((connection) => `#${connection.id}`).join(" ") || "nobody"}`);
    }

    public async listen(socketPath: string): Promise<void> {
        const server = createServer((socket) => {
            this.accept(socket);
        });
        try {
            await this.bind(server, socketPath);
        } catch (error) {
            // Stryker disable next-line ConditionalExpression: другую ошибку повторная попытка вернёт такой же
            if ((error as NodeJS.ErrnoException).code !== "EADDRINUSE") throw error;
            if (await this.isAlive(socketPath)) {
                throw new Error(`демон уже запущен на ${socketPath}`, { cause: error });
            }
            // Файл сокета остался от упавшего демона.
            // Stryker disable next-line ObjectLiteral,BooleanLiteral: файл мог убрать другой запускающийся демон
            rmSync(socketPath, { force: true });
            await this.bind(server, socketPath);
        }
        chmodSync(socketPath, 0o600);
        this.listening = { server, socketPath };
    }

    public async close(): Promise<void> {
        if (this.listening === null) return;
        const { server, socketPath } = this.listening;
        this.listening = null;
        const closed = new Promise<void>((resolve) => server.close(() => resolve()));
        for (const connection of this.connections) {
            connection.destroy();
        }
        await closed;
        rmSync(socketPath, { force: true });
    }

    private async bind(server: Server, socketPath: string): Promise<void> {
        server.listen(socketPath);
        await once(server, "listening");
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
        const connection = new RpcConnection(this.nextConnectionId++, socket, (frame, from) => {
            void this.dispatch(frame, from);
        });
        this.connections.add(connection);
        this.log.write(`#${connection.id} connected`);
        socket.on("error", () => undefined);
        socket.on("close", () => {
            this.connections.delete(connection);
            this.log.write(`#${connection.id} disconnected`);
        });
    }

    private async dispatch(frame: Frame, connection: RpcConnection): Promise<void> {
        if (!("method" in frame)) return;
        const { id, method } = frame;
        const started = this.clock.now();
        // Параметры в лог не идут: в них текст сообщений.
        const label = `#${connection.id} ${method}`;
        try {
            const handler = this.handlers.get(method);
            if (handler === undefined) throw new RpcError("unknown_method", `Демон не знает метод ${method}`);
            const result = await handler(frame.params as never, connection);
            this.log.write(`${label} ok ${this.clock.now() - started}ms`);
            connection.send({ id, result });
        } catch (error) {
            const code = error instanceof RpcError ? error.code : "internal";
            const message = errorMessage(error);
            this.log.write(`${label} failed ${this.clock.now() - started}ms: ${code}: ${message}`);
            connection.send({ id, error: { code, message } });
        }
    }
}

export const RpcServerDIToken = token<RpcServer>("RpcServer");
