import { type ConversationRef, RpcError } from "../../protocol/Protocol.ts";

const CHANNEL_ID = /^[CDG][A-Z0-9]{2,}$/;

/** Разбирает ссылку Slack или id канала. Для треда нужна ссылка на сообщение. */
export function parseTarget(target: string, thread: boolean): ConversationRef {
    let channel: string | undefined;
    let ts: string | null = null;
    if (URL.canParse(target)) {
        const url = new URL(target);
        const parts = url.pathname.split("/").filter((part) => part !== "");
        // https://team.slack.com/archives/C123/p1700000000000100?thread_ts=1700000000.000050
        if (parts[0] === "archives") {
            channel = parts[1];
            const packed = /^p\d{7,}$/.exec(String(parts[2]))?.[0];
            ts =
                url.searchParams.get("thread_ts") ??
                (packed === undefined ? null : `${packed.slice(1, -6)}.${packed.slice(-6)}`);
        }
        // https://app.slack.com/client/T123/C123/thread/C123-1700000000.000100
        if (parts[0] === "client") {
            channel = parts[2];
            ts = parts[3] === "thread" ? (parts[4]?.split("-")[1] ?? null) : null;
        }
    } else {
        channel = target;
    }
    const id = CHANNEL_ID.exec(String(channel))?.[0];
    if (id === undefined) {
        throw new RpcError("bad_target", `Не понял адрес «${target}»: нужна ссылка Slack или id канала`);
    }
    if (!thread) return { channel: id, threadTs: null };
    if (ts === null) throw new RpcError("bad_target", "Для треда нужна ссылка на сообщение");
    return { channel: id, threadTs: ts };
}

const ENTITY = /<([^<>|]+)(?:\|([^<>]*))?>/g;

/** id пользователей, упомянутых без подписи: их имена надо узнать до `plainText`. */
export function mentionedUsers(text: string): string[] {
    return [...text.matchAll(/<@[^<>|]+>/g)].map(([mention]) => mention.slice(2, -1));
}

/** Разметка Slack → текст для терминала: упоминания, каналы и ссылки без угловых скобок. */
export function plainText(text: string, userNames: ReadonlyMap<string, string>): string {
    return text
        .replace(ENTITY, (_match, body: string, label: string | undefined) => {
            if (body.startsWith("@")) return `@${label ?? userNames.get(body.slice(1)) ?? body.slice(1)}`;
            if (body.startsWith("#")) return `#${label ?? body.slice(1)}`;
            if (body.startsWith("!")) return label ?? `@${body.slice(1)}`;
            return label === undefined || label === body ? body : `${label} (${body})`;
        })
        .replaceAll("&lt;", "<")
        .replaceAll("&gt;", ">")
        .replaceAll("&amp;", "&");
}
