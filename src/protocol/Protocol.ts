/**
 * Контракт между демоном и клиентами. Новая возможность – запись в `Methods` или `Events`
 * и обработчик в демоне. Несовместимое изменение – поднять `PROTOCOL_VERSION`.
 */
export const PROTOCOL_VERSION = 1;

export interface SignedInStatus {
    /** `expired` – Slack перестал принимать токен. */
    readonly state: "signedIn" | "expired";
    readonly team: string;
    readonly user: string;
}

export type AuthStatus = SignedInStatus | { readonly state: "signedOut"; readonly team: null; readonly user: null };

export interface LoginMethod {
    readonly id: string;
    readonly title: string;
}

export interface TeamChoice {
    readonly id: string;
    readonly name: string;
}

export type LoginResult =
    | { readonly kind: "done"; readonly status: SignedInStatus }
    | { readonly kind: "openBrowser"; readonly url: string }
    | { readonly kind: "chooseTeam"; readonly teams: readonly TeamChoice[] };

/** Канал или тред в нём. */
export interface ConversationRef {
    readonly channel: string;
    readonly threadTs: string | null;
}

export interface Message {
    readonly ts: string;
    readonly author: string;
    readonly text: string;
    readonly replyCount: number;
}

export interface ConversationSnapshot {
    readonly ref: ConversationRef;
    readonly title: string;
    readonly messages: readonly Message[];
}

type NoParams = Record<string, never>;

export interface Methods {
    hello: { params: { protocol: number }; result: { protocol: number; pid: number } };
    "daemon.stop": { params: NoParams; result: null };
    "auth.status": { params: NoParams; result: AuthStatus };
    "auth.methods": { params: NoParams; result: readonly LoginMethod[] };
    /** `wait` – ждать, пока в браузере появится сессия. `team` – ответ на `chooseTeam`. */
    "auth.login": { params: { method: string; wait: boolean; team: string | null }; result: LoginResult };
    "auth.logout": { params: NoParams; result: AuthStatus };
    /** Отдаёт снимок и подписывает соединение на `conversation.message` этого канала или треда. */
    "conversation.open": { params: { target: string; thread: boolean }; result: ConversationSnapshot };
    "conversation.close": { params: { ref: ConversationRef }; result: null };
    "conversation.send": { params: { ref: ConversationRef; text: string }; result: Message };
}

export interface Events {
    "auth.changed": AuthStatus;
    /** Сообщение появилось или изменилось: заменить по `ts` или добавить. */
    "conversation.message": { ref: ConversationRef; message: Message };
}

export interface RequestFrame {
    readonly id: number;
    readonly method: string;
    readonly params: unknown;
}

export interface ResultFrame {
    readonly id: number;
    readonly result: unknown;
}

export interface ErrorFrame {
    readonly id: number;
    readonly error: { readonly code: string; readonly message: string };
}

export interface EventFrame {
    readonly event: string;
    readonly params: unknown;
}

export type Frame = RequestFrame | ResultFrame | ErrorFrame | EventFrame;

export class RpcError extends Error {
    public readonly code: string;

    public constructor(code: string, message: string) {
        super(message);
        this.code = code;
    }
}

export function conversationKey(ref: ConversationRef): string {
    return ref.threadTs === null ? ref.channel : `${ref.channel}:${ref.threadTs}`;
}
