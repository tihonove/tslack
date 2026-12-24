import type { MessageBlock, TextSpan } from "../../protocol/Protocol.ts";

import { emojiText } from "./Emoji.ts";

/** Что разбору сообщения надо знать о воркспейсе. */
export interface MessageContext {
    userName(id: string): string;
    /** С решёткой. */
    channelName(id: string): string;
    isMe(id: string): boolean;
    canDownload(url: string): boolean;
}

export type SpanStyle = Omit<TextSpan, "text">;

const INLINE = new RegExp(
    [
        String.raw`<(?<entity>[^<>|]+)(?:\|(?<label>[^<>]*))?>`,
        "`(?<code>[^`\\n]+)`",
        String.raw`(?<![\p{L}\p{N}])(?<mark>[*_~])(?=\S)(?<marked>.+?)(?<=\S)\k<mark>(?![\p{L}\p{N}])`,
        String.raw`:(?<emoji>[\p{L}\p{N}_+'-]+(?:::skin-tone-[2-6])?):`,
    ].join("|"),
    "gu",
);
const MARKS: Record<string, SpanStyle> = { "*": { bold: true }, _: { italic: true }, "~": { strike: true } };

/** Разметка Slack с абзацами: цитаты и блоки кода отдельно, остальное – текст. */
export function mrkdwnBlocks(source: string, context: MessageContext): MessageBlock[] {
    return source.split("```").flatMap((part, index): MessageBlock[] => {
        const text = part.replace(/^\n|\n$/g, "");
        if (text === "") return [];
        if (index % 2 === 1) return [{ kind: "code", text: plain(text) }];
        return groupQuotes(text).map(({ quoted, lines }): MessageBlock => {
            const block = textBlock(mrkdwnSpans(lines.join("\n"), context));
            return quoted ? { kind: "bar", color: null, blocks: [block] } : block;
        });
    });
}

/** Разметка Slack внутри абзаца. */
export function mrkdwnSpans(source: string, context: MessageContext, style: SpanStyle = {}): TextSpan[] {
    const spans: TextSpan[] = [];
    let end = 0;
    const plainUntil = (index: number): void => {
        if (index > end) spans.push({ ...style, text: unescape(source.slice(end, index)) });
    };
    for (const match of source.matchAll(INLINE)) {
        const { entity, label, code, mark, marked, emoji } = match.groups as Record<string, string | undefined>;
        plainUntil(match.index);
        end = match.index + match[0].length;
        if (entity !== undefined) spans.push(entitySpan(entity, label, context, style));
        else if (code !== undefined) spans.push({ ...style, code: true, text: plain(code) });
        else if (emoji !== undefined) spans.push({ ...style, text: emojiText(emoji) });
        else spans.push(...mrkdwnSpans(String(marked), context, { ...style, ...MARKS[String(mark)] }));
    }
    plainUntil(source.length);
    return spans;
}

export function textBlock(spans: readonly TextSpan[], prefix = ""): MessageBlock {
    return { kind: "text", prefix, spans };
}

export function userSpan(id: string, context: MessageContext, style: SpanStyle): TextSpan {
    return { ...style, text: `@${context.userName(id)}`, mention: context.isMe(id) ? "me" : "other" };
}

function groupQuotes(text: string): { quoted: boolean; lines: string[] }[] {
    const groups: { quoted: boolean; lines: string[] }[] = [];
    for (const line of text.split("\n")) {
        const content = line.replace(/^(?:&gt;|>) ?/, "");
        const quoted = content !== line;
        const last = groups.at(-1);
        if (last?.quoted === quoted) last.lines.push(content);
        else groups.push({ quoted, lines: [content] });
    }
    return groups;
}

function entitySpan(body: string, label: string | undefined, context: MessageContext, style: SpanStyle): TextSpan {
    // Подпись бывает и пустой: `<#C1|>`.
    const caption = label ? unescape(label) : null;
    const id = body.slice(1);
    if (body.startsWith("@")) {
        const span = userSpan(id, context, style);
        return caption === null ? span : { ...span, text: `@${caption}` };
    }
    if (body.startsWith("#")) {
        return { ...style, text: caption === null ? context.channelName(id) : `#${caption}`, mention: "other" };
    }
    if (body.startsWith("!date^")) return { ...style, text: caption ?? "" };
    if (body.startsWith("!subteam^")) return { ...style, text: caption ?? "@группа", mention: "other" };
    if (body.startsWith("!")) return { ...style, text: caption ?? `@${id}`, mention: "me" };
    const url = unescape(body);
    return { ...style, text: caption ?? url.replace(/^mailto:/, ""), url };
}

/** Внутри кода Slack оставляет ссылки в угловых скобках. */
function plain(text: string): string {
    return unescape(
        text.replace(/<([^<>|]+)(?:\|([^<>]*))?>/g, (_match, body: string, label?: string) => label ?? body),
    );
}

function unescape(text: string): string {
    return text.replaceAll("&lt;", "<").replaceAll("&gt;", ">").replaceAll("&amp;", "&");
}
