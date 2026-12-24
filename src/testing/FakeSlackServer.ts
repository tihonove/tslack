import { randomUUID } from "node:crypto";
import { createServer, type IncomingMessage, type Server, type ServerResponse } from "node:http";
import type { AddressInfo } from "node:net";

import { createEmulator, type Emulator } from "emulate";
import { type WebSocket, WebSocketServer } from "ws";

/** Что сломать в ответ на запрос. */
export type SlackFault =
    /** `null` – 429 без `Retry-After`. */
    | { readonly kind: "rateLimit"; readonly retryAfter: number | null }
    /** Соединение рвётся; `delivered` – успел ли Slack исполнить запрос. */
    | { readonly kind: "drop"; readonly delivered: boolean }
    | { readonly kind: "error"; readonly error: string }
    /** Готовый ответ вместо ответа эмулятора. */
    | { readonly kind: "answer"; readonly body: SlackResponse };

export interface SlackRequest {
    readonly method: string;
    readonly token: string | null;
    readonly cookie: string | null;
    readonly userAgent: string;
    readonly body: string;
}

interface PlannedFault {
    readonly fault: SlackFault;
    /** `null` – любой метод. */
    readonly method: string | null;
    times: number;
}

interface Account {
    readonly emulatorToken: string;
    /** Токены `xoxc` действуют только вместе с кукой `d`. */
    readonly cookie: string | null;
}

export type SlackResponse = Record<string, unknown> & { readonly ok: boolean };

const SCOPES = [
    "chat:write",
    "channels:read",
    "channels:history",
    "channels:join",
    "users:read",
    "team:read",
    "reactions:read",
    "reactions:write",
];

/**
 * Поддельный Slack: эмулятор Web API и прослойка с тем, чего в нём нет, – вход по куке, отозванные токены,
 * лимиты, обрывы, ограничения Enterprise, RTM и страница веб-клиента. Всё на одном порту.
 */
export class FakeSlackServer implements AsyncDisposable {
    /** Методы, закрытые на уровне организации: отвечают `enterprise_is_restricted`. */
    public readonly restrictedMethods = new Set<string>();
    public readonly requests: SlackRequest[] = [];
    /** Картинки по имени: отдаются с `/files/<имя>` тому, кто вошёл. */
    public readonly images = new Map<string, Buffer>();
    /** Аватары по имени пользователя: чего эмулятор не хранит, прослойка подмешивает в его ответы. */
    public readonly avatars = new Map<string, string>();
    /** Имена своих эмодзи воркспейса. */
    public readonly emoji: string[] = [];
    /** Поля сообщений по `ts`, поверх того, что отдал эмулятор. */
    public readonly extras = new Map<string, object>();
    /** id канала `#general`. */
    public general = "";

    private readonly accounts = new Map<string, Account>([
        ["xoxp-fake-ada", { emulatorToken: "xoxp-fake-ada", cookie: null }],
        ["xoxp-fake-grace", { emulatorToken: "xoxp-fake-grace", cookie: null }],
        ["xoxc-fake-ada", { emulatorToken: "xoxp-fake-ada", cookie: "xoxd-fake-ada" }],
    ]);
    private readonly emulator: Emulator;
    private readonly http: Server;
    private readonly rtm = new WebSocketServer({ noServer: true });
    /** Выданные и ещё не использованные адреса RTM. */
    private readonly tickets = new Set<string>();
    private faults: PlannedFault[] = [];

    private constructor(emulator: Emulator) {
        this.emulator = emulator;
        this.http = createServer((request, response) => void this.serve(request, response));
        this.http.on("upgrade", (request, socket, head) => {
            if (!this.tickets.delete(String(request.url))) {
                socket.destroy();
                return;
            }
            this.rtm.handleUpgrade(request, socket, head, (client) => this.greet(client));
        });
    }

    /** `port: 0` – любой свободный. */
    public static async start(port = 0): Promise<FakeSlackServer> {
        const emulator = await createEmulator({
            service: "slack",
            port: 0,
            seed: {
                slack: {
                    team: { name: "Fake Workspace", domain: "fake" },
                    users: [
                        { name: "ada", real_name: "Ada Lovelace" },
                        { name: "grace", real_name: "Grace Hopper" },
                    ],
                    channels: [{ name: "general", topic: "Everything" }],
                    tokens: [
                        { token: "xoxp-fake-ada", type: "user", user: "ada", scopes: SCOPES },
                        { token: "xoxp-fake-grace", type: "user", user: "grace", scopes: SCOPES },
                    ],
                },
            },
        });
        const server = new FakeSlackServer(emulator);
        await new Promise<void>((resolve, reject) => {
            server.http.once("error", reject);
            server.http.listen(port, "127.0.0.1", resolve);
        });
        const { channels } = (await server.call("ada", "conversations.list", {})) as unknown as {
            channels: { id: string; name: string }[];
        };
        server.general = String(channels.find(({ name }) => name === "general")?.id);
        for (const user of ["ada", "grace"] as const) {
            await server.call(user, "conversations.join", { channel: server.general });
        }
        return server;
    }

    public get origin(): string {
        return `http://127.0.0.1:${(this.http.address() as AddressInfo).port}`;
    }

    public get apiUrl(): string {
        return `${this.origin}/api/`;
    }

    /** Для браузера – вкладка веб-клиента, в которой уже выполнен вход. */
    public get webUrl(): string {
        return `${this.origin}/client`;
    }

    /** Запрос к эмулятору мимо прослойки: подготовить данные. */
    public async call(user: "ada" | "grace", method: string, body: Record<string, unknown>): Promise<SlackResponse> {
        const result = await this.forward(
            method,
            `xoxp-fake-${user}`,
            "application/json",
            Buffer.from(JSON.stringify(body)),
        );
        if (!result.ok) throw new Error(`${method}: ${JSON.stringify(result)}`);
        return result;
    }

    /** Сообщение в `#general` или в тред; возвращает `ts`. Клиенты RTM получают событие. */
    public async post(user: "ada" | "grace", text: string, threadTs: string | null = null): Promise<string> {
        const result = await this.call(user, "chat.postMessage", {
            channel: this.general,
            text,
            ...(threadTs === null ? {} : { thread_ts: threadTs }),
        });
        return result["ts"] as string;
    }

    /** Ссылка на `#general` или на сообщение в нём. */
    public link(ts: string | null = null): string {
        const channel = `https://fake.slack.com/archives/${this.general}`;
        return ts === null ? channel : `${channel}/p${ts.replace(".", "")}`;
    }

    /** Адрес картинки из `images`. */
    public imageUrl(name: string): string {
        return `${this.origin}/files/${name}`;
    }

    /** Slack перестаёт принимать токен: `invalid_auth`. */
    public revoke(token: string): void {
        this.accounts.delete(token);
    }

    /** Следующие `times` запросов метода (`null` – любого) получат сбой. */
    public fail(fault: SlackFault, method: string | null = null, times = 1): void {
        this.faults.push({ fault, method, times });
    }

    /** Обрывает все соединения RTM. */
    public dropSockets(): void {
        for (const client of this.rtm.clients) client.terminate();
    }

    public async [Symbol.asyncDispose](): Promise<void> {
        this.dropSockets();
        this.http.closeAllConnections();
        await new Promise((resolve) => this.http.close(resolve));
        await this.emulator.close();
    }

    private async serve(request: IncomingMessage, response: ServerResponse): Promise<void> {
        const pathname = String(request.url);
        const chunks: Buffer[] = [];
        for await (const chunk of request) chunks.push(chunk as Buffer);
        if (!pathname.startsWith("/api/") && !pathname.startsWith("/files/")) {
            this.servePage(response);
            return;
        }

        const method = pathname.replace("/api/", "");
        const token = /^Bearer (.+)$/.exec(request.headers.authorization ?? "")?.[1] ?? null;
        const cookie = /(?:^|;\s*)d=([^;]+)/.exec(request.headers.cookie ?? "")?.[1] ?? null;
        this.requests.push({
            method,
            token,
            cookie,
            userAgent: String(request.headers["user-agent"]),
            body: Buffer.concat(chunks).toString(),
        });

        if (pathname.startsWith("/files/")) {
            const image = this.images.get(pathname.slice("/files/".length));
            // Без входа Slack отвечает не ошибкой, а страницей.
            if (!this.accepts(token, cookie)) this.servePage(response);
            else response.writeHead(image === undefined ? 404 : 200, { "content-type": "image/png" }).end(image);
            return;
        }

        const reply = (body: SlackResponse): void => {
            response.writeHead(200, { "content-type": "application/json" });
            response.end(JSON.stringify(body));
        };
        const execute = (): Promise<SlackResponse> =>
            this.answer(method, token, cookie, request.headers["content-type"] ?? "", Buffer.concat(chunks));

        const fault = this.takeFault(method);
        switch (fault?.kind) {
            case undefined:
                reply(await execute());
                break;
            case "error":
                reply({ ok: false, error: fault.error });
                break;
            case "answer":
                reply(fault.body);
                break;
            case "rateLimit":
                response.writeHead(429, fault.retryAfter === null ? {} : { "retry-after": String(fault.retryAfter) });
                response.end('{"ok":false,"error":"ratelimited"}');
                break;
            case "drop":
                if (fault.delivered) await execute();
                request.socket.destroy();
        }
    }

    private async answer(
        method: string,
        token: string | null,
        cookie: string | null,
        contentType: string,
        body: Buffer,
    ): Promise<SlackResponse> {
        if (token === null) return { ok: false, error: "not_authed" };
        const account = this.accounts.get(token);
        if (account === undefined || !this.accepts(token, cookie)) return { ok: false, error: "invalid_auth" };
        if (this.restrictedMethods.has(method)) return { ok: false, error: "enterprise_is_restricted" };
        if (method === "rtm.connect") {
            const path = `/rtm?ticket=${randomUUID()}`;
            this.tickets.add(path);
            return { ok: true, url: `${this.origin.replace("http", "ws")}${path}` };
        }
        if (method === "emoji.list") {
            return { ok: true, emoji: Object.fromEntries(this.emoji.map((name) => [name, this.imageUrl(name)])) };
        }
        return this.enrich(await this.forward(method, account.emulatorToken, contentType, body));
    }

    private accepts(token: string | null, cookie: string | null): boolean {
        const account = this.accounts.get(String(token));
        return account !== undefined && (account.cookie === null || account.cookie === cookie);
    }

    private enrich(result: SlackResponse): SlackResponse {
        const { messages, user } = result as SlackResponse & {
            messages?: { ts: string }[];
            user?: { name?: string; profile?: object };
        };
        const avatar = this.avatars.get(String(user?.name));
        return {
            ...result,
            ...(messages && { messages: messages.map((item) => ({ ...item, ...this.extras.get(item.ts) })) }),
            ...(avatar && { user: { ...user, profile: { ...user?.profile, image_72: avatar } } }),
        };
    }

    private async forward(method: string, token: string, contentType: string, body: Buffer): Promise<SlackResponse> {
        const response = await fetch(`${this.emulator.url}/api/${method}`, {
            method: "POST",
            headers: { authorization: `Bearer ${token}`, "content-type": contentType },
            body: new Uint8Array(body),
        });
        const result = (await response.json()) as SlackResponse;
        if (method === "chat.postMessage" && result.ok) {
            const event = { ...(result["message"] as object), channel: result["channel"] };
            for (const client of this.rtm.clients) client.send(JSON.stringify(event));
        }
        return result;
    }

    private takeFault(method: string): SlackFault | null {
        const planned = this.faults.find((candidate) => candidate.method === null || candidate.method === method);
        if (planned === undefined) return null;
        planned.times--;
        this.faults = this.faults.filter(({ times }) => times > 0);
        return planned.fault;
    }

    private greet(client: WebSocket): void {
        client.send(JSON.stringify({ type: "hello" }));
        client.on("message", (data: Buffer) => {
            const { id, type } = JSON.parse(data.toString()) as { id: number; type: string };
            if (type === "ping") client.send(JSON.stringify({ type: "pong", reply_to: id }));
        });
    }

    private servePage(response: ServerResponse): void {
        const teams = { T_FAKE: { id: "T_FAKE", name: "Fake Workspace", token: "xoxc-fake-ada" } };
        response.writeHead(200, {
            "content-type": "text/html",
            "set-cookie": "d=xoxd-fake-ada; HttpOnly; Path=/",
        });
        response.end(
            `<!doctype html><meta charset="utf-8"><title>Fake Slack</title>
<script>localStorage.setItem("localConfig_v2", ${JSON.stringify(JSON.stringify({ teams }))});</script>
<body style="font: 16px sans-serif; padding: 2em"><h1>Fake Slack</h1><p>Signed in as ada.</p>`,
        );
    }
}
