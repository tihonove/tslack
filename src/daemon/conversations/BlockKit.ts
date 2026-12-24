import type { ImageRef, MessageBlock, TextSpan } from "../../protocol/Protocol.ts";
import type { SlackNode } from "../slack/SlackApi.ts";

import { emojiText } from "./Emoji.ts";
import { type MessageContext, mrkdwnBlocks, mrkdwnSpans, type SpanStyle, textBlock, userSpan } from "./Mrkdwn.ts";

/** Block Kit и rich text → блоки сообщения. Кнопки и формы – только подписи. */
export function blockKitBlocks(nodes: readonly SlackNode[], context: MessageContext): MessageBlock[] {
    return nodes.flatMap((node) => blockKitBlock(node, context));
}

/** Картинка блоком, а если скачать её нельзя – ссылкой. */
export function imageBlocks(
    caption: string,
    link: string | null,
    image: ImageRef,
    context: MessageContext,
): MessageBlock[] {
    const title = textBlock([{ text: `📷 ${caption}`, url: link ?? image.url }]);
    return context.canDownload(image.url) ? [title, { kind: "image", image }] : [title];
}

function blockKitBlock(node: SlackNode, context: MessageContext): MessageBlock[] {
    switch (node.type) {
        case "rich_text":
            return children(node).flatMap((element) => richTextBlock(element, context));
        case "section":
            return [
                ...textOf(node.text, context),
                ...(node.fields ?? []).flatMap((field) => textOf(field, context)),
                ...(node.accessory === undefined ? [] : controls([node.accessory], context)),
            ];
        case "header":
            return [textBlock([{ text: plainOf(node.text), bold: true }])];
        case "context": {
            const spans = children(node).flatMap((element, index) => [
                ...(index === 0 ? [] : [{ text: "  " }]),
                ...(element.type === "mrkdwn"
                    ? mrkdwnSpans(plainOf(element.text), context)
                    : [{ text: element.alt_text ?? plainOf(element.text) }]),
            ]);
            return [textBlock(spans)];
        }
        case "divider":
            return [{ kind: "divider" }];
        case "actions":
            return controls(children(node), context);
        case "image":
            return imageOf(node, context);
        case "video":
            return [textBlock([{ text: `▶ ${plainOf(node.title)}`, ...link(node.title_url) }])];
        case "file":
            // Сам файл лежит в `files` сообщения.
            return [];
        default:
            return [textBlock([{ text: `[${node.type ?? "блок"}]`, italic: true }])];
    }
}

function richTextBlock(node: SlackNode, context: MessageContext): MessageBlock[] {
    const spans = trimEnd(children(node).map((element) => richTextSpan(element, context)));
    switch (node.type) {
        case "rich_text_preformatted":
            return [{ kind: "code", text: spans.map(({ text }) => text).join("") }];
        case "rich_text_quote":
            return [{ kind: "bar", color: null, blocks: [textBlock(spans)] }];
        case "rich_text_list": {
            const indent = "  ".repeat(node.indent ?? 0);
            const first = (node.offset ?? 0) + 1;
            return children(node).map((item, index) =>
                textBlock(
                    trimEnd(children(item).map((element) => richTextSpan(element, context))),
                    `${indent}${node.style === "ordered" ? `${first + index}.` : "•"} `,
                ),
            );
        }
        default:
            return [textBlock(spans)];
    }
}

function richTextSpan(node: SlackNode, context: MessageContext): TextSpan {
    const style = spanStyle(node.style);
    const text = plainOf(node.text);
    switch (node.type) {
        case "link":
            return { ...style, text: text || String(node.url), ...link(node.url) };
        case "emoji":
            return { ...style, text: emojiText(node.name ?? "") };
        case "user":
            return userSpan(String(node.user_id), context, style);
        case "usergroup":
            return { ...style, text: "@группа", mention: "other" };
        case "channel":
            return { ...style, text: context.channelName(String(node.channel_id)), mention: "other" };
        case "broadcast":
            return { ...style, text: `@${String(node.range)}`, mention: "me" };
        default:
            return { ...style, text: text || (node.fallback ?? node.value ?? "") };
    }
}

function spanStyle(style: unknown): SpanStyle {
    const { bold, italic, strike, code } = (style ?? {}) as SpanStyle;
    return { ...(bold && { bold }), ...(italic && { italic }), ...(strike && { strike }), ...(code && { code }) };
}

/** Абзац rich text кончается переводом строки, если за ним идёт список или цитата. */
function trimEnd(spans: readonly TextSpan[]): TextSpan[] {
    return spans.map((span, index) =>
        index === spans.length - 1 ? { ...span, text: span.text.replace(/\n$/, "") } : span,
    );
}

function controls(nodes: readonly SlackNode[], context: MessageContext): MessageBlock[] {
    const images = nodes.filter(({ type }) => type === "image").flatMap((node) => imageOf(node, context));
    const labels = nodes
        .map((node) => ({ text: plainOf(node.text) || plainOf(node.placeholder), ...link(node.url) }))
        .filter(({ text }) => text !== "")
        .flatMap(({ text, ...rest }, index) => [
            ...(index === 0 ? [] : [{ text: "  " }]),
            { ...rest, text: `[${text}]` },
        ]);
    return labels.length === 0 ? images : [...images, textBlock(labels)];
}

function imageOf(node: SlackNode, context: MessageContext): MessageBlock[] {
    const caption = plainOf(node.title) || (node.alt_text ?? "");
    const url = node.image_url;
    if (url === undefined) return [textBlock([{ text: `📷 ${caption}` }])];
    const image = { url, width: node.image_width ?? null, height: node.image_height ?? null };
    return imageBlocks(caption, null, image, context);
}

function textOf(node: string | SlackNode | undefined, context: MessageContext): MessageBlock[] {
    if (typeof node === "object" && node.type === "plain_text") return [textBlock([{ text: plainOf(node) }])];
    return mrkdwnBlocks(plainOf(node), context);
}

/** Текст узла: строка у rich text, вложенный объект у Block Kit. */
function plainOf(node: string | SlackNode | undefined): string {
    if (typeof node !== "object") return node ?? "";
    const text = plainOf(node.text);
    return node.type === "plain_text" ? text.replace(/:([\w+'-]+):/g, (_match, name: string) => emojiText(name)) : text;
}

function children(node: SlackNode): readonly SlackNode[] {
    return node.elements ?? [];
}

function link(url: string | undefined): SpanStyle {
    return url === undefined ? {} : { url };
}
