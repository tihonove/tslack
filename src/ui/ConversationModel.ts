import type { IDaemonClient } from "../client/DaemonClient.ts";
import {
    conversationKey,
    type ConversationRef,
    type EmojiChoice,
    type Message,
    RpcError,
} from "../protocol/Protocol.ts";

/** Состояние одной ленты – канала или треда: снимок от демона плюс его события. */
export class ConversationModel {
    public title = "";
    public messages: readonly Message[] = [];
    public loading = true;
    /** Текст последней ошибки загрузки или отправки. */
    public error: string | null = null;

    private readonly client: IDaemonClient;
    private readonly target: string;
    private readonly thread: boolean;
    private readonly listeners = new Set<() => void>();
    private readonly subscriptions: readonly (() => void)[];
    private ref: ConversationRef | null = null;

    /** `target` – ссылка Slack или id канала; `thread` – показать тред, а не канал. */
    public constructor(client: IDaemonClient, target: string, thread: boolean) {
        this.client = client;
        this.target = target;
        this.thread = thread;
        this.subscriptions = [
            client.on("conversation.message", ({ ref, message }) => {
                if (!this.isMine(ref)) return;
                this.messages = [...this.messages.filter((existing) => existing.ts !== message.ts), message].sort(
                    (left, right) => Number(left.ts) - Number(right.ts),
                );
                this.changed();
            }),
            client.on("conversation.reactions", ({ ref, ts, reactions }) => {
                if (!this.isMine(ref)) return;
                this.messages = this.messages.map((message) =>
                    message.ts === ts ? { ...message, reactions } : message,
                );
                this.changed();
            }),
        ];
    }

    public onChange(listener: () => void): void {
        this.listeners.add(listener);
    }

    /** Загружает ленту заново. */
    public async load(): Promise<void> {
        this.loading = true;
        this.changed();
        await this.attempt(async () => {
            const snapshot = await this.client.call("conversation.open", { target: this.target, thread: this.thread });
            this.ref = snapshot.ref;
            this.title = snapshot.title;
            this.messages = snapshot.messages;
        });
        this.loading = false;
        this.changed();
    }

    /** `true` – сообщение ушло. */
    public async send(text: string): Promise<boolean> {
        const ref = this.ref;
        if (ref === null) return false;
        const sent = await this.attempt(async () => {
            await this.client.call("conversation.send", { ref, text });
        });
        this.changed();
        return sent;
    }

    /** Ставит или снимает мою реакцию; лента меняется, когда ответит Slack. */
    public async react(ts: string, name: string, on: boolean): Promise<void> {
        const ref = this.ref;
        if (ref === null) return;
        await this.attempt(async () => {
            await this.client.call("conversation.react", { ref, ts, name, on });
        });
        this.changed();
    }

    /** Эмодзи по куску имени. */
    public async findEmoji(query: string): Promise<readonly EmojiChoice[]> {
        let found: readonly EmojiChoice[] = [];
        const isDone = await this.attempt(async () => {
            found = await this.client.call("emoji.find", { query });
        });
        if (!isDone) this.changed();
        return found;
    }

    public dispose(): void {
        for (const unsubscribe of this.subscriptions) unsubscribe();
        if (this.ref !== null) {
            this.client.call("conversation.close", { ref: this.ref }).catch(() => undefined);
        }
    }

    private isMine(ref: ConversationRef): boolean {
        return this.ref !== null && conversationKey(ref) === conversationKey(this.ref);
    }

    private async attempt(action: () => Promise<void>): Promise<boolean> {
        try {
            await action();
            this.error = null;
            return true;
        } catch (error) {
            if (!(error instanceof RpcError)) throw error;
            this.error = error.message;
            return false;
        }
    }

    private changed(): void {
        for (const listener of this.listeners) {
            listener();
        }
    }
}
