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
