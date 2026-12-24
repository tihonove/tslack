import type { IDaemonClient } from "../client/DaemonClient.ts";
import { type ConversationRef, conversationKey, type Message, RpcError } from "../protocol/Protocol.ts";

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
    private readonly unsubscribe: () => void;
    private ref: ConversationRef | null = null;

    /** `target` – ссылка Slack или id канала; `thread` – показать тред, а не канал. */
    public constructor(client: IDaemonClient, target: string, thread: boolean) {
        this.client = client;
        this.target = target;
        this.thread = thread;
        this.unsubscribe = client.on("conversation.message", ({ ref, message }) => {
            if (this.ref === null || conversationKey(ref) !== conversationKey(this.ref)) return;
            this.messages = [...this.messages.filter((existing) => existing.ts !== message.ts), message].sort(
                (left, right) => Number(left.ts) - Number(right.ts),
            );
            this.changed();
        });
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

    public dispose(): void {
        this.unsubscribe();
        if (this.ref !== null) {
            this.client.call("conversation.close", { ref: this.ref }).catch(() => undefined);
        }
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
