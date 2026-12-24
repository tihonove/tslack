import { existsSync, readFileSync, writeFileSync } from "node:fs";
import type { AddressInfo } from "node:net";
import { join } from "node:path";

import { type WebSocket, WebSocketServer } from "ws";

import { TempDir } from "./TempDir.ts";

export interface FakeTab {
    readonly url?: string;
    readonly targetId?: string;
}

interface CdpRequest {
    readonly id: number;
    readonly method: string;
    readonly params: unknown;
}

/**
 * Команда `terminal-browser` и протокол отладки одной вкладки. Настоящий браузер в тестах недоступен:
 * каталог `binDir` – весь `PATH` проверяемого процесса.
 */
export class FakeBrowser implements AsyncDisposable {
    /** Содержимое `localConfig_v2`; `null` – в Slack ещё не вошли. */
    public localConfig: string | null = null;
    /** Кука `d`; `null` – её нет. */
    public cookie: string | null = null;
    /** Страница не дала выполнить скрипт и прочитать куки: ответы без данных. */
    public blank = false;
    /** Вкладка принимает соединение, но на команды не отвечает. */
    public silent = false;
    public readonly requests: CdpRequest[] = [];
    private readonly dir = new TempDir();
    private readonly server: WebSocketServer;

    private constructor(server: WebSocketServer) {
        this.server = server;
        server.on("connection", (socket) => {
            socket.on("message", (data: Buffer) => this.answer(socket, JSON.parse(data.toString()) as CdpRequest));
        });
        writeFileSync(
            join(this.binDir, "terminal-browser"),
            `#!/bin/sh\necho "$*" >> '${this.callsPath}'\nif [ "$1" = ls ]; then /bin/cat '${this.listPath}'; fi\n`,
            { mode: 0o755 },
        );
        this.showTabs([]);
    }

    public static async start(): Promise<FakeBrowser> {
        const server = new WebSocketServer({ host: "127.0.0.1", port: 0 });
        await new Promise((resolve) => server.once("listening", resolve));
        return new FakeBrowser(server);
    }

    public get binDir(): string {
        return this.dir.path;
    }

    public get cdpPort(): number {
        return (this.server.address() as AddressInfo).port;
    }

    /** Сколько соединений держит проверяемый код. */
    public get connections(): number {
        return this.server.clients.size;
    }

    /** С какими аргументами запускали `terminal-browser`. */
    public get calls(): string[] {
        return existsSync(this.callsPath) ? readFileSync(this.callsPath, "utf8").trimEnd().split("\n") : [];
    }

    public showTabs(tabs: readonly FakeTab[]): void {
        this.list(JSON.stringify({ browsers: [{ cdpPort: this.cdpPort, tabs }] }));
    }

    /** Ответ `terminal-browser ls` как есть. */
    public list(output: string): void {
        writeFileSync(this.listPath, output);
    }

    public signIn(teams: Record<string, { id?: string; name?: string; token?: string }>, cookie: string): void {
        this.localConfig = JSON.stringify({ teams });
        this.cookie = cookie;
    }

    public async [Symbol.asyncDispose](): Promise<void> {
        for (const client of this.server.clients) client.terminate();
        await new Promise((resolve) => this.server.close(resolve));
        this.dir[Symbol.dispose]();
    }

    private get callsPath(): string {
        return join(this.dir.path, "calls");
    }

    private get listPath(): string {
        return join(this.dir.path, "list.json");
    }

    private answer(socket: WebSocket, request: CdpRequest): void {
        this.requests.push(request);
        if (this.silent) return;
        // Настоящий браузер вперемешку с ответами шлёт события.
        socket.send(JSON.stringify({ method: "Network.dataReceived", params: {} }));
        if (this.blank) {
            socket.send(
                JSON.stringify({ id: request.id, result: request.method === "Runtime.evaluate" ? { result: {} } : {} }),
            );
            return;
        }
        const result =
            request.method === "Runtime.evaluate"
                ? { result: { value: JSON.stringify([this.localConfig, "FakeBrowser/1.0"]) } }
                : {
                      cookies: [
                          { name: "b", value: "other" },
                          ...(this.cookie === null ? [] : [{ name: "d", value: this.cookie }]),
                      ],
                  };
        socket.send(JSON.stringify({ id: request.id, result }));
    }
}
