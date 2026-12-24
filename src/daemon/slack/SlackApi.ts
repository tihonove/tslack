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
    readonly userId: string;
}

export interface SlackUser {
    readonly name: string;
    /** Адрес аватара. */
    readonly avatar: string | null;
}

/**
 * Узел Block Kit или rich text: демон читает из него только эти поля. Виды узлов различает `type`,
 * неизвестные Slack добавляет без предупреждения.
 */
export interface SlackNode {
    readonly type?: string;
    readonly text?: string | SlackNode;
    readonly elements?: readonly SlackNode[];
    readonly fields?: readonly SlackNode[];
    readonly accessory?: SlackNode;
    readonly style?: unknown;
    readonly indent?: number;
    readonly offset?: number;
    readonly url?: string;
    readonly name?: string;
    readonly unicode?: string;
    readonly user_id?: string;
    readonly channel_id?: string;
    readonly range?: string;
    readonly value?: string;
    readonly fallback?: string;
    readonly placeholder?: SlackNode;
    readonly title?: SlackNode;
    readonly title_url?: string;
    readonly alt_text?: string;
    readonly image_url?: string;
    readonly image_width?: number;
    readonly image_height?: number;
}

export interface SlackAttachment {
    readonly color?: string;
    readonly pretext?: string;
    readonly author_name?: string;
    readonly service_name?: string;
    readonly title?: string;
    readonly title_link?: string;
    readonly text?: string;
    readonly fields?: readonly { readonly title?: string; readonly value?: string }[];
    readonly blocks?: readonly SlackNode[];
    readonly image_url?: string;
    readonly image_width?: number;
    readonly image_height?: number;
    readonly files?: readonly SlackFile[];
    readonly footer?: string;
    readonly fallback?: string;
}

export interface SlackFile {
    readonly name?: string;
    readonly title?: string;
    readonly mode?: string;
    readonly pretty_type?: string;
    readonly size?: number;
    readonly permalink?: string;
    /** Адреса и размеры превью: `thumb_720`, `thumb_720_w`, `thumb_video` и другие. */
    readonly [field: string]: unknown;
}

export interface SlackReaction {
    readonly name?: string;
    readonly count?: number;
    readonly users?: readonly string[];
}

/** Поля сообщения Slack, которые читает демон. */
export interface SlackMessage {
    readonly ts?: string;
    readonly thread_ts?: string;
    readonly subtype?: string;
    readonly user?: string;
    readonly username?: string;
    readonly bot_id?: string;
    readonly bot_profile?: { readonly name?: string; readonly icons?: { readonly image_72?: string } };
    readonly text?: string;
    readonly blocks?: readonly SlackNode[];
    readonly edited?: object;
    readonly reactions?: readonly SlackReaction[];
    readonly reply_count?: number;
    readonly files?: readonly SlackFile[];
    readonly attachments?: readonly SlackAttachment[];
}

/** Граница со Slack. В тестах подменяется целиком. */
export interface ISlackApi {
    /** Ошибки – `RpcError`; `auth_expired`, если Slack не принял токен. */
    authTest(credentials: SlackCredentials): Promise<SlackIdentity>;
    /** От старых к новым. */
    history(credentials: SlackCredentials, channel: string): Promise<SlackMessage[]>;
    replies(credentials: SlackCredentials, channel: string, threadTs: string): Promise<SlackMessage[]>;
    post(credentials: SlackCredentials, channel: string, threadTs: string | null, text: string): Promise<SlackMessage>;
    /** Ставит или снимает реакцию. Уже стоит или уже снята – не ошибка. */
    react(credentials: SlackCredentials, channel: string, ts: string, name: string, on: boolean): Promise<void>;
    reactions(credentials: SlackCredentials, channel: string, ts: string): Promise<readonly SlackReaction[]>;
    /** Имена своих эмодзи воркспейса. */
    customEmoji(credentials: SlackCredentials): Promise<readonly string[]>;
    user(credentials: SlackCredentials, user: string): Promise<SlackUser>;
    /** С префиксом: `#канал` или `@собеседник`. */
    channelName(credentials: SlackCredentials, channel: string): Promise<string>;
    /** Можно ли скачать картинку: только у самого Slack, чужие адреса из сообщений демон не открывает. */
    canDownload(url: string): boolean;
    download(credentials: SlackCredentials, url: string): Promise<Buffer>;
}

const AUTH_ERRORS = new Set(["invalid_auth", "not_authed", "token_revoked", "token_expired", "account_inactive"]);
/** Реакция и так в нужном состоянии: например, первый запрос дошёл, а ответ на него потерялся. */
const ALREADY_DONE = new Set(["already_reacted", "no_reaction"]);
const HISTORY_LIMIT = 100;
/** Аватары лежат на `slack-edge.com`, а у не загрузивших свой – на Gravatar. */
const IMAGE_HOSTS = /(^|\.)(slack\.com|slack-edge\.com|gravatar\.com)$/;
const IMAGE_BYTES_LIMIT = 20 * 1024 * 1024;
const DOWNLOAD_TIMEOUT_MS = 30_000;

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
        return { team: response.team ?? "", user: response.user ?? "", userId: response.user_id ?? "" };
    }

    public async history(credentials: SlackCredentials, channel: string): Promise<SlackMessage[]> {
        const response = await this.call("conversations.history", () =>
            this.client(credentials).conversations.history({ channel, limit: HISTORY_LIMIT }),
        );
        return ((response.messages ?? []) as SlackMessage[]).reverse();
    }

    public async replies(credentials: SlackCredentials, channel: string, threadTs: string): Promise<SlackMessage[]> {
        const response = await this.call("conversations.replies", () =>
            this.client(credentials).conversations.replies({ channel, ts: threadTs, limit: HISTORY_LIMIT }),
        );
        return (response.messages ?? []) as SlackMessage[];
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
        return { ...(response.message as SlackMessage | undefined), ts: response.ts ?? "" };
    }

    public async react(
        credentials: SlackCredentials,
        channel: string,
        ts: string,
        name: string,
        on: boolean,
    ): Promise<void> {
        const { reactions } = this.client(credentials);
        const reaction = { channel, timestamp: ts, name };
        await this.call(on ? "reactions.add" : "reactions.remove", async () => {
            try {
                await (on ? reactions.add(reaction) : reactions.remove(reaction));
            } catch (error) {
                if (!(error instanceof WebAPIPlatformError && ALREADY_DONE.has(error.data.error))) throw error;
            }
        });
    }

    public async reactions(
        credentials: SlackCredentials,
        channel: string,
        ts: string,
    ): Promise<readonly SlackReaction[]> {
        const response = await this.call("reactions.get", () =>
            // `full` – иначе у частых реакций список поставивших обрезан, и себя в нём можно не найти.
            this.client(credentials).reactions.get({ channel, timestamp: ts, full: true }),
        );
        return response.message?.reactions ?? [];
    }

    public async customEmoji(credentials: SlackCredentials): Promise<readonly string[]> {
        const response = await this.call("emoji.list", () => this.client(credentials).emoji.list());
        return Object.keys(response.emoji ?? {});
    }

    public async user(credentials: SlackCredentials, user: string): Promise<SlackUser> {
        const response = await this.call("users.info", () => this.client(credentials).users.info({ user }));
        const profile = response.user?.profile;
        // Незаполненное имя Slack отдаёт пустой строкой.
        const names = [profile?.display_name, profile?.real_name, response.user?.name];
        return { name: names.find((name) => Boolean(name)) ?? user, avatar: profile?.image_72 ?? null };
    }

    public async channelName(credentials: SlackCredentials, channel: string): Promise<string> {
        const response = await this.call("conversations.info", () =>
            this.client(credentials).conversations.info({ channel }),
        );
        // В типах библиотеки у личного канала нет поля `user`.
        const info: { name?: string; is_im?: boolean; user?: string } | undefined = response.channel;
        if (info?.is_im && info.user !== undefined) return `@${(await this.user(credentials, info.user)).name}`;
        return `#${info?.name ?? channel}`;
    }

    public canDownload(url: string): boolean {
        if (!URL.canParse(url)) return false;
        const { origin, protocol, hostname } = new URL(url);
        return this.isApiOrigin(origin) || (protocol === "https:" && IMAGE_HOSTS.test(hostname));
    }

    public async download(credentials: SlackCredentials, url: string): Promise<Buffer> {
        if (!this.canDownload(url)) throw new RpcError("image_failed", "Картинка лежит не в Slack");
        const { origin, hostname } = new URL(url);
        const own = this.isApiOrigin(origin) || hostname.endsWith(".slack.com");
        const started = this.clock.now();
        const result = await this.fetchImage(url, own ? this.headers(credentials) : {}).catch(() => "unreachable");
        this.log.write(
            `slack image ${typeof result === "string" ? "failed" : "ok"} ${this.clock.now() - started}ms` +
                (typeof result === "string" ? `: ${result}` : ""),
        );
        if (typeof result === "string") throw new RpcError("image_failed", `Картинка не загрузилась (${result})`);
        return result;
    }

    /** Содержимое или причина, по которой его нет. */
    private async fetchImage(url: string, headers: Record<string, string>): Promise<Buffer | string> {
        const response = await fetch(url, { headers, signal: AbortSignal.timeout(DOWNLOAD_TIMEOUT_MS) });
        // Без входа Slack отвечает не ошибкой, а страницей.
        const isImage = response.headers.get("content-type")?.startsWith("image/") === true;
        const tooBig = Number(response.headers.get("content-length")) > IMAGE_BYTES_LIMIT;
        if (response.ok && isImage && !tooBig) return Buffer.from(await response.arrayBuffer());
        await response.body?.cancel();
        if (!response.ok) return `http ${response.status}`;
        return isImage ? "too big" : "not an image";
    }

    private isApiOrigin(origin: string): boolean {
        return origin === new URL(this.config.slackApiUrl).origin;
    }

    private headers(credentials: SlackCredentials): Record<string, string> {
        return {
            Authorization: `Bearer ${credentials.token}`,
            ...sessionHeaders(credentials),
        };
    }

    private client(credentials: SlackCredentials): WebClient {
        // При повторном входе токен часто прежний, меняется только кука.
        if (this.cached === null || !isDeepStrictEqual(this.cached.credentials, credentials)) {
            const client = new WebClient(credentials.token, {
                slackApiUrl: this.config.slackApiUrl,
                headers: sessionHeaders(credentials),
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

function sessionHeaders({ cookie, userAgent }: SlackCredentials): Record<string, string> {
    return {
        ...(cookie === null ? {} : { Cookie: `d=${cookie}` }),
        ...(userAgent === null ? {} : { "User-Agent": userAgent }),
    };
}

export const SlackApiDIToken = token<ISlackApi>("SlackApi");
