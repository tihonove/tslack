import { token } from "../../di/Container.ts";
import type { EmojiChoice } from "../../protocol/Protocol.ts";
import { AuthService, AuthServiceDIToken } from "../auth/AuthService.ts";
import { type ISlackApi, SlackApiDIToken } from "../slack/SlackApi.ts";

import { popularEmoji, searchEmoji } from "./Emoji.ts";

/** Подбирает эмодзи по имени: стандартные и свои у воркспейса. */
export class EmojiService {
    public static dependencies = [AuthServiceDIToken, SlackApiDIToken] as const;

    private readonly auth: AuthService;
    private readonly slack: ISlackApi;
    private custom: Promise<readonly string[]> | null = null;

    public constructor(auth: AuthService, slack: ISlackApi) {
        this.auth = auth;
        this.slack = slack;
        auth.onChanged(() => (this.custom = null));
    }

    /** С пустого запроса начинается выбор: частые – сразу, а свои эмодзи тем временем читаются заново. */
    public async find(query: string): Promise<readonly EmojiChoice[]> {
        const name = query.replaceAll(":", "").trim();
        if (name === "") {
            this.custom = this.readCustom();
            return popularEmoji();
        }
        this.custom ??= this.readCustom();
        return searchEmoji(name, await this.custom);
    }

    private readCustom(): Promise<readonly string[]> {
        // Список может быть закрыт организацией: стандартных это не касается.
        return this.auth.withCredentials((credentials) => this.slack.customEmoji(credentials)).catch(() => []);
    }
}

export const EmojiServiceDIToken = token<EmojiService>("EmojiService");
