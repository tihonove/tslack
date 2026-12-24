import type { Socket } from "node:net";

import { JsonLines } from "../protocol/JsonLines.ts";
import { type Events, type Frame, type Methods, RpcError } from "../protocol/Protocol.ts";

/** Всё, что окну или команде нужно от демона. В тестах подменяется целиком. */
export interface IDaemonClient {
    call<M extends keyof Methods>(method: M, params: Methods[M]["params"]): Promise<Methods[M]["result"]>;
    /** Возвращает функцию отписки. */
    on<E extends keyof Events>(event: E, listener: (params: Events[E]) => void): () => void;
}

interface PendingCall {
    readonly resolve: (result: unknown) => void;
    readonly reject: (error: Error) => void;
}

export class DaemonClient implements IDaemonClient {
    private readonly socket: Socket;
    private readonly lines: JsonLines;
    private readonly pending = new Map<number, PendingCall>();
    private readonly listeners = new Map<string, Set<(params: never) => void>>();
    private nextId = 1;

    public constructor(socket: Socket) {
        this.socket = socket;
        this.lines = new JsonLines(socket, (frame) => {
            this.receive(frame);
        });
        socket.on("error", () => undefined);
        socket.on("close", () => {
            for (const call of this.pending.values()) {
                call.reject(new RpcError("disconnected", "Соединение с демоном закрыто"));
            }
        });
    }

    public call<M extends keyof Methods>(method: M, params: Methods[M]["params"]): Promise<Methods[M]["result"]> {
        return new Promise<Methods[M]["result"]>((resolve, reject) => {
            if (this.socket.destroyed) {
                reject(new RpcError("disconnected", "Соединение с демоном закрыто"));
                return;
            }
            const id = this.nextId++;
            this.pending.set(id, { resolve: resolve as (result: unknown) => void, reject });
            this.lines.send({ id, method, params });
        });
    }

    public on<E extends keyof Events>(event: E, listener: (params: Events[E]) => void): () => void {
        const listeners = this.listeners.get(event) ?? new Set();
        this.listeners.set(event, listeners);
        listeners.add(listener);
        return () => listeners.delete(listener);
    }

    public close(): void {
        this.socket.destroy();
    }

    private receive(frame: Frame): void {
        if ("event" in frame) {
            for (const listener of this.listeners.get(frame.event) ?? []) {
                listener(frame.params as never);
            }
            return;
        }
        if ("method" in frame) return;
        const call = this.pending.get(frame.id);
        if (call === undefined) return;
        // Stryker disable next-line CallExpression: без удаления копится память, поведение то же
        this.pending.delete(frame.id);
        if ("error" in frame) {
            call.reject(new RpcError(frame.error.code, frame.error.message));
        } else {
            call.resolve(frame.result);
        }
    }
}
