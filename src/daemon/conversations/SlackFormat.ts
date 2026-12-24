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
            const packed = /^p(\d+)(\d{6})$/.exec(parts[2] ?? "");
            ts = url.searchParams.get("thread_ts") ?? (packed === null ? null : `${packed[1]}.${packed[2]}`);
        }
        // https://app.slack.com/client/T123/C123/thread/C123-1700000000.000100
        if (parts[0] === "client") {
            channel = parts[2];
            ts = parts[3] === "thread" ? (parts[4]?.split("-")[1] ?? null) : null;
        }
    } else {
        channel = target;
    }
    if (channel === undefined || !CHANNEL_ID.test(channel)) {
        throw new RpcError("bad_target", `Не понял адрес «${target}»: нужна ссылка Slack или id канала`);
    }
    if (!thread) return { channel, threadTs: null };
    if (ts === null) throw new RpcError("bad_target", "Для треда нужна ссылка на сообщение");
    return { channel, threadTs: ts };
}

const ENTITY = /<([^<>|]+)(?:\|([^<>]*))?>/g;

/** id пользователей, упомянутых без подписи: их имена надо узнать до `plainText`. */
export function mentionedUsers(text: string): string[] {
    return [...text.matchAll(ENTITY)].flatMap(([, body, label]) =>
        body?.startsWith("@") && label === undefined ? [body.slice(1)] : [],
    );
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
