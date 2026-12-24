import { token } from "../../di/Container.ts";
import type { ConversationRef, ConversationSnapshot, Message } from "../../protocol/Protocol.ts";
import { AuthService, AuthServiceDIToken } from "../auth/AuthService.ts";
import { type ISlackApi, SlackApiDIToken, type SlackCredentials, type SlackMessage } from "../slack/SlackApi.ts";
import { mentionedUsers, parseTarget, plainText } from "./SlackFormat.ts";

export class ConversationService {
    public static dependencies = [AuthServiceDIToken, SlackApiDIToken] as const;

    private readonly auth: AuthService;
    private readonly slack: ISlackApi;
    private readonly userNames = new Map<string, Promise<string>>();
    private readonly listeners = new Set<(ref: ConversationRef, message: Message) => void>();

    public constructor(auth: AuthService, slack: ISlackApi) {
        this.auth = auth;
        this.slack = slack;
        auth.onChanged(() => this.userNames.clear());
    }

    public onMessage(listener: (ref: ConversationRef, message: Message) => void): void {
        this.listeners.add(listener);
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

    private async toMessage(credentials: SlackCredentials, raw: SlackMessage): Promise<Message> {
        const source = raw.text ?? "";
        const mentioned = mentionedUsers(source);
        const names = await Promise.all(mentioned.map((user) => this.userName(credentials, user)));
        const hasAttachments = (raw.files?.length ?? 0) + (raw.attachments?.length ?? 0) > 0;
        return {
            ts: raw.ts ?? "",
            author:
                raw.user === undefined
                    ? (raw.bot_profile?.name ?? raw.username ?? "бот")
                    : await this.userName(credentials, raw.user),
            text: [
                plainText(source, new Map(mentioned.map((user, index) => [user, names[index] ?? user]))),
                hasAttachments ? "[вложение]" : "",
            ]
                .filter((part) => part !== "")
                .join(" "),
            replyCount: raw.reply_count ?? 0,
        };
    }

    private userName(credentials: SlackCredentials, user: string): Promise<string> {
        let name = this.userNames.get(user);
        if (name === undefined) {
            // Имя не узнали – показываем id, лента от этого не ломается.
            name = this.slack.userName(credentials, user).catch(() => user);
            this.userNames.set(user, name);
        }
        return name;
    }
}

export const ConversationServiceDIToken = token<ConversationService>("ConversationService");
