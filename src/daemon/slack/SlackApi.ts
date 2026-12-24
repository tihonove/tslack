import { isDeepStrictEqual } from "node:util";

import { LogLevel, SlackError, WebAPIPlatformError, WebClient } from "@slack/web-api";

import { ClockDIToken, type IClock } from "../../common/Clock.ts";
import { token } from "../../di/Container.ts";
import { RpcError } from "../../protocol/Protocol.ts";
import { type DaemonConfig, DaemonConfigDIToken } from "../DaemonConfig.ts";
import { Log, LogDIToken } from "../Log.ts";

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
    public static dependencies = [DaemonConfigDIToken, LogDIToken, ClockDIToken] as const;

    private readonly config: DaemonConfig;
    private readonly log: Log;
    private readonly clock: IClock;
    private cached: { readonly credentials: SlackCredentials; readonly client: WebClient } | null = null;

    public constructor(config: DaemonConfig, log: Log, clock: IClock) {
        this.config = config;
        this.log = log;
        this.clock = clock;
    }

    public async authTest(credentials: SlackCredentials): Promise<SlackIdentity> {
        const response = await this.call("auth.test", () => this.client(credentials).auth.test());
        return { team: response.team ?? "", user: response.user ?? "" };
    }

    public async history(credentials: SlackCredentials, channel: string): Promise<SlackMessage[]> {
        const response = await this.call("conversations.history", () =>
            this.client(credentials).conversations.history({ channel, limit: HISTORY_LIMIT }),
        );
        return (response.messages ?? []).reverse();
    }

    public async replies(credentials: SlackCredentials, channel: string, threadTs: string): Promise<SlackMessage[]> {
        const response = await this.call("conversations.replies", () =>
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
        const response = await this.call("chat.postMessage", () =>
            this.client(credentials).chat.postMessage({
                channel,
                text,
                thread_ts: threadTs ?? undefined,
            }),
        );
        return { ...response.message, ts: response.ts ?? "" };
    }

    public async userName(credentials: SlackCredentials, user: string): Promise<string> {
        const response = await this.call("users.info", () => this.client(credentials).users.info({ user }));
        const profile = response.user?.profile;
        // Незаполненное имя Slack отдаёт пустой строкой.
        return [profile?.display_name, profile?.real_name, response.user?.name].find((name) => Boolean(name)) ?? user;
    }

    public async channelName(credentials: SlackCredentials, channel: string): Promise<string> {
        const response = await this.call("conversations.info", () =>
            this.client(credentials).conversations.info({ channel }),
        );
        // В типах библиотеки у личного канала нет поля `user`.
        const info: { name?: string; is_im?: boolean; user?: string } | undefined = response.channel;
        if (info?.is_im && info.user !== undefined) return `@${await this.userName(credentials, info.user)}`;
        return `#${info?.name ?? channel}`;
    }

    private client(credentials: SlackCredentials): WebClient {
        // При повторном входе токен часто прежний, меняется только кука.
        if (this.cached === null || !isDeepStrictEqual(this.cached.credentials, credentials)) {
            const client = new WebClient(credentials.token, {
                slackApiUrl: this.config.slackApiUrl,
                headers: {
                    ...(credentials.cookie === null ? {} : { Cookie: `d=${credentials.cookie}` }),
                    ...(credentials.userAgent === null ? {} : { "User-Agent": credentials.userAgent }),
                },
                logLevel: LogLevel.ERROR,
                retryConfig: { retries: 2 },
            });
            this.cached = { credentials, client };
        }
        return this.cached.client;
    }

    /** Наружу уходит только код ошибки: в исходной ошибке лежат заголовки запроса. */
    private async call<T>(method: string, request: () => Promise<T>): Promise<T> {
        const started = this.clock.now();
        try {
            const response = await request();
            this.log.write(`slack ${method} ok ${this.clock.now() - started}ms`);
            return response;
        } catch (error) {
            const slackError = error instanceof WebAPIPlatformError ? error.data.error : null;
            const code = slackError ?? (error instanceof SlackError ? error.code : "unknown");
            this.log.write(`slack ${method} failed ${this.clock.now() - started}ms: ${code}`);
            if (slackError === null) {
                throw new RpcError("slack_unreachable", `Slack недоступен (${code})`);
            }
            throw AUTH_ERRORS.has(slackError)
                ? new RpcError("auth_expired", "Сессия Slack недействительна. Выполни tslack login")
                : new RpcError("slack_error", `Slack ответил на ${method} ошибкой ${slackError}`);
        }
    }
}

export const SlackApiDIToken = token<ISlackApi>("SlackApi");
