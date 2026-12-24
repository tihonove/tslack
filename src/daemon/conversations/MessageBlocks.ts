import type { ImageRef, MessageBlock, TextSpan } from "../../protocol/Protocol.ts";
import type { SlackAttachment, SlackFile, SlackMessage } from "../slack/SlackApi.ts";

import { blockKitBlocks, imageBlocks } from "./BlockKit.ts";
import { type MessageContext, mrkdwnBlocks, mrkdwnSpans, textBlock } from "./Mrkdwn.ts";

/** Превью от большего к меньшему: первое, которое есть у файла. */
const THUMBNAILS = ["thumb_720", "thumb_480", "thumb_360", "thumb_video", "thumb_pdf"];

/** Всё содержимое сообщения: текст, карточки ссылок, файлы. */
export function messageBlocks(message: SlackMessage, context: MessageContext): MessageBlock[] {
    return [
        ...bodyBlocks(message, context),
        ...(message.attachments ?? []).flatMap((attachment) => attachmentBlocks(attachment, context)),
        ...(message.files ?? []).flatMap((file) => fileBlocks(file, context)),
    ];
}

/** В блоках разметка точнее, а у части ботов текст и вовсе пустой. */
function bodyBlocks(
    { blocks, text }: { readonly blocks?: SlackMessage["blocks"]; readonly text?: string },
    context: MessageContext,
): MessageBlock[] {
    return blocks === undefined || blocks.length === 0
        ? mrkdwnBlocks(text ?? "", context)
        : blockKitBlocks(blocks, context);
}

function attachmentBlocks(attachment: SlackAttachment, context: MessageContext): MessageBlock[] {
    const { title, title_link, image_url, footer } = attachment;
    const line = (spans: readonly TextSpan[]): MessageBlock[] => (spans.length === 0 ? [] : [textBlock(spans)]);
    const source = attachment.author_name ?? attachment.service_name;
    const blocks = [
        ...line(source === undefined ? [] : [{ text: source, bold: true }]),
        ...line(
            title === undefined
                ? []
                : mrkdwnSpans(title, context, { bold: true, ...(title_link === undefined ? {} : { url: title_link }) }),
        ),
        ...bodyBlocks(attachment, context),
        ...(attachment.fields ?? []).flatMap((field) =>
            line([{ text: `${field.title ?? ""}: `, bold: true }, ...mrkdwnSpans(field.value ?? "", context)]),
        ),
        ...(image_url === undefined
            ? []
            : imageBlocks(
                  "картинка",
                  null,
                  {
                      url: image_url,
                      width: attachment.image_width ?? null,
                      height: attachment.image_height ?? null,
                  },
                  context,
              )),
        ...(attachment.files ?? []).flatMap((file) => fileBlocks(file, context)),
        ...line(footer === undefined ? [] : mrkdwnSpans(footer, context, { italic: true })),
    ];
    const content = blocks.length === 0 ? mrkdwnBlocks(attachment.fallback ?? "", context) : blocks;
    return [
        ...mrkdwnBlocks(attachment.pretext ?? "", context),
        ...(content.length === 0 ? [] : [{ kind: "bar", color: barColor(attachment.color), blocks: content } as const]),
    ];
}

function barColor(color: string | undefined): string | null {
    const named = { good: "2eb886", warning: "daa038", danger: "a30200" }[color ?? ""] ?? color;
    const hex = /^#?([0-9a-f]{6})$/i.exec(named ?? "")?.[1];
    return hex === undefined ? null : `#${hex.toLowerCase()}`;
}

function fileBlocks(file: SlackFile, context: MessageContext): MessageBlock[] {
    if (file.mode === "tombstone") return [textBlock([{ text: "Файл удалён", italic: true }])];
    const name = [file.title, file.name].find((candidate) => Boolean(candidate)) ?? "файл";
    const link = file.permalink === undefined ? {} : { url: file.permalink };
    const details = [file.pretty_type, file.size === undefined ? undefined : formatSize(file.size)]
        .filter((detail) => Boolean(detail))
        .join(", ");
    const image = thumbnail(file);
    const title = textBlock([
        { text: `${image === null ? "📎" : "📷"} ` },
        { text: name, ...link },
        ...(details === "" ? [] : [{ text: ` (${details})` }]),
    ]);
    return image !== null && context.canDownload(image.url) ? [title, { kind: "image", image }] : [title];
}

function thumbnail(file: SlackFile): ImageRef | null {
    for (const field of THUMBNAILS) {
        const url = file[field];
        if (typeof url === "string") return { url, width: size(file[`${field}_w`]), height: size(file[`${field}_h`]) };
    }
    return null;
}

/** Размеры превью Slack отдаёт то числом, то строкой. */
function size(value: unknown): number | null {
    return Number(value) || null;
}

function formatSize(bytes: number): string {
    if (bytes < 1024) return `${bytes} Б`;
    const kilobytes = bytes / 1024;
    return kilobytes < 1024 ? `${Math.round(kilobytes)} КБ` : `${(kilobytes / 1024).toFixed(1).replace(".", ",")} МБ`;
}
