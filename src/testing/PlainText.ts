import type { Message, MessageBlock } from "../protocol/Protocol.ts";

/** Текст сообщения без оформления – чтобы сверить содержание, а не разметку. */
export function plainText({ blocks }: Pick<Message, "blocks">): string {
    return blocks.map(blockText).join("\n");
}

function blockText(block: MessageBlock): string {
    switch (block.kind) {
        case "text":
            return block.prefix + block.spans.map(({ text }) => text).join("");
        case "code":
            return block.text;
        case "bar":
            return plainText(block);
        case "divider":
        case "image":
            return `[${block.kind}]`;
    }
}

/** Сообщение, у которого есть только текст. */
export function textMessage(ts: string, author: { id: string; name: string }, text: string): Message {
    return {
        ts,
        kind: "message",
        author: { ...author, avatar: null },
        blocks: [{ kind: "text", prefix: "", spans: [{ text }] }],
        edited: false,
        reactions: [],
        replyCount: 0,
    };
}
