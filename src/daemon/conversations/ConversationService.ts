import { token } from "../../di/Container.ts";
import type {
    ConversationRef,
    ConversationSnapshot,
    Message,
    MessageAuthor,
    Reaction,
} from "../../protocol/Protocol.ts";
import { AuthService, AuthServiceDIToken } from "../auth/AuthService.ts";
import {
    type ISlackApi,
    SlackApiDIToken,
    type SlackCredentials,
    type SlackMessage,
    type SlackReaction,
    type SlackUser,
} from "../slack/SlackApi.ts";

import { emojiText } from "./Emoji.ts";
import { messageBlocks } from "./MessageBlocks.ts";
import type { MessageContext } from "./Mrkdwn.ts";
import { parseTarget } from "./SlackFormat.ts";

/** Сообщения, которые Slack пишет сам: вход в канал, смена темы, закреплённое сообщение. */
const SYSTEM_SUBTYPES = /^(channel|group)_|^(pinned_item|bot_add|bot_remove|reminder_add|tombstone)$/;

export type ReactionsListener = (ref: ConversationRef, ts: string, reactions: readonly Reaction[]) => void;

export class ConversationService {
    public static dependencies = [AuthServiceDIToken, SlackApiDIToken] as const;

    private readonly auth: AuthService;
    private readonly slack: ISlackApi;
    private readonly users = new Map<string, Promise<SlackUser>>();
    private readonly channelNames = new Map<string, Promise<string>>();
    private myId: Promise<string> | null = null;
    private readonly listeners = new Set<(ref: ConversationRef, message: Message) => void>();
    private readonly reactionsListeners = new Set<ReactionsListener>();

    public constructor(auth: AuthService, slack: ISlackApi) {
        this.auth = auth;
        this.slack = slack;
        auth.onChanged(() => {
            this.users.clear();
            this.channelNames.clear();
            this.myId = null;
        });
    }

    public onMessage(listener: (ref: ConversationRef, message: Message) => void): void {
        this.listeners.add(listener);
    }

    /** Сообщение с ответами видно и в канале, и в треде: событие приходит для каждой ленты. */
    public onReactions(listener: ReactionsListener): void {
        this.reactionsListeners.add(listener);
    }

    public async open(target: string, thread: boolean): Promise<ConversationSnapshot> {
        const ref = parseTarget(target, thread);
        const { channel, threadTs } = ref;
        return await this.auth.withCredentials(async (credentials) => {
            const [name, raw] = await Promise.all([
                this.slack.channelName(credentials, channel),
                threadTs === null
                    ? this.slack.history(credentials, channel)
                    : this.slack.replies(credentials, channel, threadTs),
            ]);
            const messages = await Promise.all(raw.map((message) => this.toMessage(credentials, message)));
            return { ref, title: threadTs === null ? name : `${name} › тред`, messages };
        });
    }

    public async send(ref: ConversationRef, text: string): Promise<Message> {
        const message = await this.auth.withCredentials(async (credentials) =>
            this.toMessage(credentials, await this.slack.post(credentials, ref.channel, ref.threadTs, text)),
        );
        for (const listener of this.listeners) {
            listener(ref, message);
        }
        return message;
    }

    public async react({ channel, threadTs }: ConversationRef, ts: string, name: string, on: boolean): Promise<void> {
        const reactions = await this.auth.withCredentials(async (credentials) => {
            await this.slack.react(credentials, channel, ts, name, on);
            const [raw, myId] = await Promise.all([
                this.slack.reactions(credentials, channel, ts),
                this.me(credentials),
            ]);
            return toReactions(raw, myId);
        });
        for (const listener of this.reactionsListeners) {
            listener({ channel, threadTs: null }, ts, reactions);
            listener({ channel, threadTs: threadTs ?? ts }, ts, reactions);
        }
    }

    private async toMessage(credentials: SlackCredentials, raw: SlackMessage): Promise<Message> {
        const [author, context, myId] = await Promise.all([
            this.author(credentials, raw),
            this.context(credentials, raw),
            this.me(credentials),
        ]);
        return {
            ts: raw.ts ?? "",
            kind: SYSTEM_SUBTYPES.test(String(raw.subtype)) ? "system" : "message",
            author,
            blocks: messageBlocks(raw, context),
            edited: raw.edited !== undefined,
            reactions: toReactions(raw.reactions ?? [], myId),
            replyCount: raw.reply_count ?? 0,
        };
    }

    private async author(credentials: SlackCredentials, raw: SlackMessage): Promise<MessageAuthor> {
        if (raw.user !== undefined && raw.subtype !== "bot_message") {
            return { id: raw.user, ...(await this.user(credentials, raw.user)) };
        }
        const name = raw.username ?? raw.bot_profile?.name ?? "бот";
        return { id: `${raw.bot_id ?? ""}:${name}`, name, avatar: raw.bot_profile?.icons?.image_72 ?? null };
    }

    /**
     * Имена узнаются до разбора: первый проход только собирает, кто и что упомянуто, поэтому сам разбор
     * остаётся синхронным.
     */
    private async context(credentials: SlackCredentials, raw: SlackMessage): Promise<MessageContext> {
        const userIds = new Set<string>();
        const channelIds = new Set<string>();
        messageBlocks(raw, {
            userName: (id) => {
                userIds.add(id);
                return id;
            },
            channelName: (id) => {
                channelIds.add(id);
                return id;
            },
            // Результат этого прохода выбрасывается.
            // Stryker disable next-line ArrowFunction,BooleanLiteral
            isMe: () => false,
            // Stryker disable next-line ArrowFunction,BooleanLiteral
            canDownload: () => false,
        });
        const [myId, users, channels] = await Promise.all([
            this.me(credentials),
            Promise.all([...userIds].map(async (id) => [id, (await this.user(credentials, id)).name] as const)),
            Promise.all([...channelIds].map(async (id) => [id, await this.channelName(credentials, id)] as const)),
        ]);
        const userNames = new Map(users);
        const channelNames = new Map(channels);
        return {
            userName: (id) => String(userNames.get(id)),
            channelName: (id) => String(channelNames.get(id)),
            isMe: (id) => id === myId,
            canDownload: (url) => this.slack.canDownload(url),
        };
    }

    // Имя не узнали – показываем id, лента от этого не ломается.

    private user(credentials: SlackCredentials, id: string): Promise<SlackUser> {
        return remember(this.users, id, () =>
            this.slack.user(credentials, id).catch(() => ({ name: id, avatar: null })),
        );
    }

    private channelName(credentials: SlackCredentials, id: string): Promise<string> {
        return remember(this.channelNames, id, () => this.slack.channelName(credentials, id).catch(() => `#${id}`));
    }

    private me(credentials: SlackCredentials): Promise<string> {
        this.myId ??= this.slack.authTest(credentials).then(
            ({ userId }) => userId,
            () => {
                // Своё id нужно только для подсветки; спросим в следующий раз.
                this.myId = null;
                // Stryker disable next-line StringLiteral: такого id нет ни у кого
                return "";
            },
        );
        return this.myId;
    }
}

function toReactions(raw: readonly SlackReaction[], myId: string): Reaction[] {
    return raw.map(({ name = "", count = 0, users }) => ({
        name,
        emoji: emojiText(name),
        count,
        mine: users?.includes(myId) === true,
    }));
}

function remember<T>(known: Map<string, Promise<T>>, id: string, ask: () => Promise<T>): Promise<T> {
    const value = known.get(id) ?? ask();
    known.set(id, value);
    return value;
}

export const ConversationServiceDIToken = token<ConversationService>("ConversationService");
