import type {
    ISlackApi,
    SlackCredentials,
    SlackIdentity,
    SlackMessage,
    SlackReaction,
    SlackUser,
} from "../daemon/slack/SlackApi.ts";
import { RpcError } from "../protocol/Protocol.ts";

/** Slack в памяти: один канал `C01`, имена пользователей и флаг «токен не принят». */
export class FakeSlackApi implements ISlackApi {
    public readonly messages: SlackMessage[] = [];
    public readonly users = new Map<string, string>();
    /** Адреса аватаров по id пользователя. */
    public readonly avatars = new Map<string, string>();
    /** Содержимое картинок по адресу. Других демон скачать не может. */
    public readonly images = new Map<string, Buffer>();
    /** Свои эмодзи воркспейса; `null` – список закрыт организацией. */
    public emoji: string[] | null = [];
    /** Каждый запрос отвечает как Slack с недействительным токеном. */
    public rejectsToken = false;
    /** Код ошибки, которой отвечает каждый запрос. */
    public failure: string | null = null;
    private clock = 1700000000;

    public async authTest(): Promise<SlackIdentity> {
        this.check();
        return { team: "Test Team", user: "ada", userId: "U1" };
    }

    public async history(): Promise<SlackMessage[]> {
        this.check();
        return this.messages.filter((message) => message.thread_ts === undefined || message.thread_ts === message.ts);
    }

    public async replies(_credentials: SlackCredentials, _channel: string, threadTs: string): Promise<SlackMessage[]> {
        this.check();
        return this.messages.filter((message) => message.ts === threadTs || message.thread_ts === threadTs);
    }

    public async post(
        _credentials: SlackCredentials,
        _channel: string,
        threadTs: string | null,
        text: string,
    ): Promise<SlackMessage> {
        this.check();
        return this.add("U1", text, threadTs);
    }

    public async react(
        _credentials: SlackCredentials,
        _channel: string,
        ts: string,
        name: string,
        on: boolean,
    ): Promise<void> {
        const present = (await this.reactions(_credentials, _channel, ts)) as Required<SlackReaction>[];
        const users = new Map(present.map((reaction) => [reaction.name, new Set(reaction.users)]));
        if (on) users.set(name, new Set([...(users.get(name) ?? []), "U1"]));
        else users.get(name)?.delete("U1");
        const index = this.messages.findIndex((message) => message.ts === ts);
        this.messages[index] = {
            ...this.messages[index],
            reactions: [...users]
                .filter(([, reacted]) => reacted.size > 0)
                .map(([key, reacted]) => ({ name: key, users: [...reacted], count: reacted.size })),
        };
    }

    public async reactions(
        _credentials: SlackCredentials,
        _channel: string,
        ts: string,
    ): Promise<readonly SlackReaction[]> {
        this.check();
        return this.messages.find((message) => message.ts === ts)?.reactions ?? [];
    }

    public async customEmoji(): Promise<readonly string[]> {
        this.check();
        if (this.emoji === null) throw new RpcError("slack_error", "Slack ответил ошибкой");
        return this.emoji;
    }

    public async user(_credentials: SlackCredentials, user: string): Promise<SlackUser> {
        this.check();
        return { name: this.users.get(user) ?? user, avatar: this.avatars.get(user) ?? null };
    }

    public canDownload(url: string): boolean {
        return this.images.has(url);
    }

    public async download(_credentials: SlackCredentials, url: string): Promise<Buffer> {
        this.check();
        const image = this.images.get(url);
        if (image === undefined) throw new RpcError("image_failed", "Картинка не загрузилась");
        return image;
    }

    public async channelName(): Promise<string> {
        this.check();
        return "#general";
    }

    public add(user: string, text: string, threadTs: string | null): SlackMessage {
        const message: SlackMessage = {
            ts: `${this.clock++}.000100`,
            user,
            text,
            ...(threadTs === null ? {} : { thread_ts: threadTs }),
        };
        this.messages.push(message);
        return message;
    }

    private check(): void {
        if (this.rejectsToken) throw new RpcError("auth_expired", "Сессия Slack недействительна");
        if (this.failure !== null) throw new RpcError(this.failure, "Сбой Slack");
    }
}
