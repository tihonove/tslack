/**
 * Контракт между демоном и клиентами. Новая возможность – запись в `Methods` или `Events`
 * и обработчик в демоне. Несовместимое изменение – поднять `PROTOCOL_VERSION`.
 */
export const PROTOCOL_VERSION = 3;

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

/** Кусок текста с одним оформлением. `url` – куда ведёт ссылка, `mention` – упоминание меня или кого-то ещё. */
export interface TextSpan {
    readonly text: string;
    readonly bold?: boolean;
    readonly italic?: boolean;
    readonly strike?: boolean;
    readonly code?: boolean;
    readonly url?: string;
    readonly mention?: "me" | "other";
}

/** Картинка, которую демон умеет отдать через `image.load`. Размеры – в пикселях, если Slack их прислал. */
export interface ImageRef {
    readonly url: string;
    readonly width: number | null;
    readonly height: number | null;
}

export type MessageBlock =
    /** `prefix` – маркер пункта списка с отступом: следующие строки выравниваются по тексту за ним. */
    | { readonly kind: "text"; readonly prefix: string; readonly spans: readonly TextSpan[] }
    | { readonly kind: "code"; readonly text: string }
    /** Цитата или карточка ссылки: содержимое за вертикальной чертой. `color` – `#rrggbb`. */
    | { readonly kind: "bar"; readonly color: string | null; readonly blocks: readonly MessageBlock[] }
    | { readonly kind: "divider" }
    | { readonly kind: "image"; readonly image: ImageRef };

export interface MessageAuthor {
    readonly id: string;
    readonly name: string;
    /** Адрес для `image.load`. */
    readonly avatar: string | null;
}

export interface Reaction {
    /** Имя в Slack, без двоеточий: его принимает `conversation.react`. */
    readonly name: string;
    /** Символ эмодзи, а у своих эмодзи воркспейса – `:имя:`. */
    readonly emoji: string;
    readonly count: number;
    /** Среди поставивших есть я. */
    readonly mine: boolean;
}

/** Эмодзи, которым можно ответить. */
export type EmojiChoice = Pick<Reaction, "name" | "emoji">;

export interface Message {
    readonly ts: string;
    /** `system` – событие канала вроде «вошёл в канал». */
    readonly kind: "message" | "system";
    readonly author: MessageAuthor;
    readonly blocks: readonly MessageBlock[];
    readonly edited: boolean;
    readonly reactions: readonly Reaction[];
    readonly replyCount: number;
}

/** `png` – файл PNG, `pixels` – подряд идущие байты RGB. */
export type ImageFormat = "png" | "pixels";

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
    /** Ставит (`on`) или снимает мою реакцию. Что получилось, приходит событием `conversation.reactions`. */
    "conversation.react": { params: { ref: ConversationRef; ts: string; name: string; on: boolean }; result: null };
    /** Подходящие к началу имени, лучшие – первыми; на пустой запрос – самые частые. */
    "emoji.find": { params: { query: string }; result: readonly EmojiChoice[] };
    /** Картинка ровно в `width`×`height` пикселей, данные – в base64. Адрес – из сообщения или автора. */
    "image.load": {
        params: { url: string; width: number; height: number; format: ImageFormat };
        result: { data: string };
    };
}

export interface Events {
    "auth.changed": AuthStatus;
    /** Сообщение появилось или изменилось: заменить по `ts` или добавить. */
    "conversation.message": { ref: ConversationRef; message: Message };
    /** У сообщения изменились реакции: `reactions` – все, что есть теперь. */
    "conversation.reactions": { ref: ConversationRef; ts: string; reactions: readonly Reaction[] };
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
