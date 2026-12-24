import type { ISlackApi, SlackCredentials, SlackIdentity, SlackMessage } from "../daemon/slack/SlackApi.ts";
import { RpcError } from "../protocol/Protocol.ts";

/** Slack в памяти: один канал `C01`, имена пользователей и флаг «токен не принят». */
export class FakeSlackApi implements ISlackApi {
    public readonly messages: SlackMessage[] = [];
    public readonly users = new Map<string, string>();
    /** Каждый запрос отвечает как Slack с недействительным токеном. */
    public rejectsToken = false;
    /** Код ошибки, которой отвечает каждый запрос. */
    public failure: string | null = null;
    private clock = 1700000000;

    public async authTest(): Promise<SlackIdentity> {
        this.check();
        return { team: "Test Team", user: "ada" };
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

    public async userName(_credentials: SlackCredentials, user: string): Promise<string> {
        this.check();
        return this.users.get(user) ?? user;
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
