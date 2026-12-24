import { ErrorCode, LogLevel, WebClient } from "@slack/web-api";

import { token } from "../../di/Container.ts";
import { RpcError } from "../../protocol/Protocol.ts";
import { type DaemonConfig, DaemonConfigDIToken } from "../DaemonConfig.ts";

export interface SlackCredentials {
    readonly token: string;
    /** Кука `d`: нужна токенам `xoxc` из браузера. */
    readonly cookie: string | null;
    /** User-Agent браузера, выдавшего токен: запросы демона должны быть похожи на его запросы. */
    readonly userAgent: string | null;
}

export interface SlackIdentity {
    readonly team: string;
    readonly user: string;
}

/** Поля сообщения Slack, которые читает демон. */
export interface SlackMessage {
    readonly ts?: string;
    readonly thread_ts?: string;
    readonly user?: string;
    readonly username?: string;
    readonly bot_profile?: { readonly name?: string };
    readonly text?: string;
    readonly reply_count?: number;
    readonly files?: readonly unknown[];
    readonly attachments?: readonly unknown[];
}

/** Граница со Slack. В тестах подменяется целиком. */
export interface ISlackApi {
    /** Ошибки – `RpcError`; `auth_expired`, если Slack не принял токен. */
    authTest(credentials: SlackCredentials): Promise<SlackIdentity>;
    /** От старых к новым. */
    history(credentials: SlackCredentials, channel: string): Promise<SlackMessage[]>;
    replies(credentials: SlackCredentials, channel: string, threadTs: string): Promise<SlackMessage[]>;
    post(credentials: SlackCredentials, channel: string, threadTs: string | null, text: string): Promise<SlackMessage>;
    userName(credentials: SlackCredentials, user: string): Promise<string>;
    /** С префиксом: `#канал` или `@собеседник`. */
    channelName(credentials: SlackCredentials, channel: string): Promise<string>;
}

const AUTH_ERRORS = new Set(["invalid_auth", "not_authed", "token_revoked", "token_expired", "account_inactive"]);
const HISTORY_LIMIT = 100;

export class SlackWebApi implements ISlackApi {
    public static dependencies = [DaemonConfigDIToken] as const;

    private readonly config: DaemonConfig;
    private cached: { readonly token: string; readonly client: WebClient } | null = null;

    public constructor(config: DaemonConfig) {
        this.config = config;
    }

    public async authTest(credentials: SlackCredentials): Promise<SlackIdentity> {
        const response = await this.call(() => this.client(credentials).auth.test());
        return { team: response.team ?? "", user: response.user ?? "" };
    }

    public async history(credentials: SlackCredentials, channel: string): Promise<SlackMessage[]> {
        const response = await this.call(() =>
            this.client(credentials).conversations.history({ channel, limit: HISTORY_LIMIT }),
        );
        return (response.messages ?? []).reverse();
    }

    public async replies(credentials: SlackCredentials, channel: string, threadTs: string): Promise<SlackMessage[]> {
        const response = await this.call(() =>
            this.client(credentials).conversations.replies({ channel, ts: threadTs, limit: HISTORY_LIMIT }),
        );
        return response.messages ?? [];
    }

    public async post(
        credentials: SlackCredentials,
        channel: string,
        threadTs: string | null,
        text: string,
    ): Promise<SlackMessage> {
        const response = await this.call(() =>
            this.client(credentials).chat.postMessage({
                channel,
                text,
                ...(threadTs === null ? {} : { thread_ts: threadTs }),
            }),
        );
        return { ...response.message, ts: response.ts ?? "" };
    }

    public async userName(credentials: SlackCredentials, user: string): Promise<string> {
        const response = await this.call(() => this.client(credentials).users.info({ user }));
        const profile = response.user?.profile;
        return profile?.display_name || profile?.real_name || response.user?.name || user;
    }

    public async channelName(credentials: SlackCredentials, channel: string): Promise<string> {
        const response = await this.call(() => this.client(credentials).conversations.info({ channel }));
        // В типах библиотеки у личного канала нет поля `user`.
        const info = response.channel as { name?: string; is_im?: boolean; user?: string } | undefined;
        if (info?.is_im && info.user !== undefined) return `@${await this.userName(credentials, info.user)}`;
        return `#${info?.name ?? channel}`;
    }

    private client(credentials: SlackCredentials): WebClient {
        if (this.cached?.token !== credentials.token) {
            const client = new WebClient(credentials.token, {
                ...(this.config.slackApiUrl === null ? {} : { slackApiUrl: this.config.slackApiUrl }),
                headers: {
                    ...(credentials.cookie === null ? {} : { Cookie: `d=${credentials.cookie}` }),
                    ...(credentials.userAgent === null ? {} : { "User-Agent": credentials.userAgent }),
                },
                logLevel: LogLevel.ERROR,
                retryConfig: { retries: 2 },
            });
            this.cached = { token: credentials.token, client };
        }
        return this.cached.client;
    }

    /** Наружу уходит только код ошибки: в исходной ошибке лежат заголовки запроса. */
    private async call<T>(request: () => Promise<T>): Promise<T> {
        try {
            return await request();
        } catch (error) {
            const coded = error as { code?: string; data?: { error?: string } };
            if (coded.code === ErrorCode.PlatformError) {
                const slackError = coded.data?.error ?? "unknown_error";
                throw AUTH_ERRORS.has(slackError)
                    ? new RpcError("auth_expired", "Сессия Slack недействительна. Выполни tslack login")
                    : new RpcError("slack_error", `Slack ответил ошибкой ${slackError}`);
            }
            throw new RpcError("slack_unreachable", `Slack недоступен (${coded.code ?? "unknown"})`);
        }
    }
}

export const SlackApiDIToken = token<ISlackApi>("SlackApi");
