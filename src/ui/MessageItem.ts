import { packRgb, parseHexColor } from "@tuidom/core/common/colorUtils";
import { StyleFlags } from "@tuidom/core/common/styleFlags";
import type { RenderContext } from "@tuidom/core/dom/tuiElement";

import type { ImageRef, Message, MessageAuthor, MessageBlock, TextSpan } from "../protocol/Protocol.ts";

import { dim, type Glyph, glyphs, type GlyphStyle, widthOf, wrap } from "./Glyphs.ts";
import type { CellBox, ImageCells, ImageLoader } from "./ImageLoader.ts";
import type { FeedItem, FeedPalette } from "./MessageFeedElement.ts";

/** Место сообщения в ленте. */
export interface MessagePlace {
    /** Подпись дня, если с этого сообщения он начинается. */
    readonly day: string | null;
    readonly time: string;
    /** Продолжает серию того же автора: без шапки и аватара. */
    readonly continues: boolean;
    /** Самое первое в ленте: отступ сверху не нужен. */
    readonly first: boolean;
}

interface Line {
    readonly glyphs: readonly Glyph[];
    /** Строка картинки: рисуется после символов. */
    readonly image?: { readonly url: string; readonly box: CellBox; readonly row: number };
    /** Фон до правого края, как у блока кода. */
    readonly filled?: boolean;
}

/** Клетка вдвое выше своей ширины, так что 4×2 – квадрат. */
const AVATAR: CellBox = { columns: 4, rows: 2 };
/** Ширина колонки с аватаром: содержимое начинается за ней. */
export const GUTTER = AVATAR.columns + 1;
const IMAGE_MAX: CellBox = { columns: 60, rows: 10 };
/** Размер клетки в пикселях, от которого считается естественный размер картинки. */
const CELL_PIXELS = { width: 10, height: 20 };
const UNKNOWN_SIZE = { width: 400, height: 200 };
const AVATAR_COLORS = ["#b5475f", "#a8622d", "#7d7a28", "#3f8551", "#2f7f8a", "#4169b0", "#7a55b5", "#a04b93"];

const LINK: GlyphStyle = { flags: StyleFlags.Underline, fg: "textLink.foreground" };
const MENTION: GlyphStyle = { fg: "textLink.foreground" };
const MENTION_ME: GlyphStyle = { flags: StyleFlags.Bold, fg: packRgb(30, 30, 30), bg: "editorWarning.foreground" };
const CODE: GlyphStyle = { fg: "list.highlightForeground", bg: "editorWidget.background" };
const BLANK: Line = { glyphs: [] };

/** Сообщение в ленте: день, шапка, содержимое, реакции. */
export class MessageItem implements FeedItem {
    public readonly id: string;
    public readonly message: Message;
    public readonly place: MessagePlace;
    private readonly images: ImageLoader;
    private readonly hyperlinks: boolean;
    private laidOut: { readonly width: number; readonly lines: readonly Line[]; readonly bodyTop: number } | null =
        null;

    /** `hyperlinks` – терминал понимает OSC 8. */
    public constructor(message: Message, place: MessagePlace, images: ImageLoader, hyperlinks: boolean) {
        this.id = message.ts;
        this.message = message;
        this.place = place;
        this.images = images;
        this.hyperlinks = hyperlinks;
    }

    public height(width: number): number {
        return this.layout(width).lines.length;
    }

    public margin(width: number): number {
        return this.layout(width).bodyTop;
    }

    public paint(context: RenderContext, width: number, palette: FeedPalette): void {
        const { lines, bodyTop } = this.layout(width);
        const above = { ...palette, background: palette.marginBackground };
        for (const [y, line] of lines.entries()) {
            let x = 0;
            const put = (glyph: Glyph): void => {
                this.paintGlyph(context, x, y, glyph, y < bodyTop ? above : palette);
                x += glyph.width;
            };
            line.glyphs.forEach(put);
            if (line.filled) glyphs(" ".repeat(Math.max(0, width - x)), CODE).forEach(put);
            if (line.image !== undefined) {
                const { url, box, row } = line.image;
                const picture = this.images.picture(url, box) ?? emptyPicture(box, palette);
                paintPicture(context, picture, x, y, { columns: box.columns, rows: 1 }, row, palette);
            }
        }
        if (this.hasHeader) this.paintAvatar(context, bodyTop, palette);
    }

    /** Имя реакции, нарисованной в этой клетке. */
    public reactionAt(width: number, x: number, y: number): string | null {
        let right = 0;
        const glyph = this.layout(width).lines[y]?.glyphs.find((candidate) => (right += candidate.width) > x);
        return glyph?.style.reaction ?? null;
    }

    private get hasHeader(): boolean {
        return this.message.kind === "message" && !this.place.continues;
    }

    private layout(width: number): { readonly lines: readonly Line[]; readonly bodyTop: number } {
        // Stryker disable next-line ConditionalExpression: только экономит работу
        if (this.laidOut?.width !== width) {
            const above = this.above(width);
            const body = this.hasHeader ? [...this.header(), ...this.body(width)] : this.body(width);
            // Аватару нужны две строки, даже если сообщение пустое.
            while (body.length < (this.hasHeader ? AVATAR.rows : 1)) body.push(BLANK);
            this.laidOut = { width, lines: [...above, ...body], bodyTop: above.length };
        }
        return this.laidOut;
    }

    private above(width: number): Line[] {
        const { day, continues, first } = this.place;
        const gap = first || (continues && day === null) ? [] : [BLANK];
        if (day === null) return gap;
        const label = `── ${day} `;
        return [...gap, { glyphs: dim(label.padEnd(width, "─")) }, BLANK];
    }

    private header(): Line[] {
        const name = glyphs(this.message.author.name, { flags: StyleFlags.Bold });
        return [{ glyphs: [...indent(GUTTER), ...name, ...dim(`  ${this.place.time}`)] }];
    }

    private body(width: number): Line[] {
        const { message } = this;
        const inner = Math.max(1, width - GUTTER);
        if (message.kind === "system") {
            const text = [...message.blocks.flatMap(plainGlyphs), ...dim(`  ${this.place.time}`)];
            return indented(textLines(text, inner));
        }
        const lines = message.blocks.flatMap((block) => blockLines(block, inner));
        if (message.edited) lines.push(...textLines(dim("(изменено)"), inner));
        const footer = footerGlyphs(message);
        if (footer.length > 0) lines.push(...textLines(footer, inner));
        return indented(lines);
    }

    private paintAvatar(context: RenderContext, top: number, palette: FeedPalette): void {
        const { author } = this.message;
        const picture = author.avatar === null ? null : this.images.halfBlocks(author.avatar, AVATAR);
        paintPicture(context, picture ?? initials(author), 0, top, AVATAR, 0, palette);
    }

    private paintGlyph(context: RenderContext, x: number, y: number, glyph: Glyph, palette: FeedPalette): void {
        const { flags = StyleFlags.None, fg, bg, url } = glyph.style;
        context.setCell(x, y, {
            char: url === undefined || !this.hyperlinks ? glyph.char : hyperlink(glyph.char, url),
            fg: fg === undefined ? palette.foreground : palette.resolve(fg),
            bg: bg === undefined ? palette.background : palette.resolve(bg),
            style: flags,
            width: glyph.width,
        });
    }
}

/** Адреса, на которые ссылается сообщение: по порядку, без повторов. */
export function messageLinks(blocks: readonly MessageBlock[]): string[] {
    const links = blocks.flatMap((block) => {
        if (block.kind === "bar") return messageLinks(block.blocks);
        return block.kind === "text" ? block.spans.flatMap(({ url }) => safeUrl(url) ?? []) : [];
    });
    return [...new Set(links)];
}

function blockLines(block: MessageBlock, width: number): Line[] {
    switch (block.kind) {
        case "text": {
            const prefix = glyphs(block.prefix);
            const hang = indent(widthOf(prefix));
            const lines = wrap(block.spans.flatMap(spanGlyphs), Math.max(1, width - hang.length));
            return lines.map((line, index) => ({ glyphs: [...(index === 0 ? prefix : hang), ...line] }));
        }
        case "code":
            return wrap(glyphs(block.text, CODE), width).map((line) => ({ glyphs: line, filled: true }));
        case "bar": {
            const edge = glyphs(
                "┃ ",
                block.color === null ? { flags: StyleFlags.Dim } : { fg: parseHexColor(block.color) },
            );
            return block.blocks
                .flatMap((child) => blockLines(child, Math.max(1, width - edge.length)))
                .map((line) => ({ ...line, glyphs: [...edge, ...line.glyphs] }));
        }
        case "divider":
            return [{ glyphs: dim("─".repeat(width)) }];
        case "image": {
            const box = imageBox(block.image, width);
            return Array.from({ length: box.rows }, (_, row) => ({
                glyphs: [],
                image: { url: block.image.url, box, row },
            }));
        }
    }
}

function spanGlyphs({ text, bold, italic, strike, code, url, mention }: TextSpan): Glyph[] {
    const link = safeUrl(url);
    const base = {
        ...(code ? CODE : {}),
        ...(mention === "other" ? MENTION : {}),
        ...(mention === "me" ? MENTION_ME : {}),
        ...(link === null ? {} : { ...LINK, url: link }),
    };
    const flags =
        (base.flags ?? StyleFlags.None) |
        (bold ? StyleFlags.Bold : 0) |
        (italic ? StyleFlags.Italic : 0) |
        (strike ? StyleFlags.Strikethrough : 0);
    return glyphs(text, { ...base, flags });
}

function plainGlyphs(block: MessageBlock): Glyph[] {
    return block.kind === "text" ? dim(block.spans.map(({ text }) => text).join("")) : [];
}

function footerGlyphs({ reactions, replyCount }: Message): Glyph[] {
    // Неразрывный пробел: счётчик не отрывается от своей реакции.
    const chips = reactions.map(({ name, emoji, count, mine }) =>
        glyphs(`${emoji}\u00A0${count}`, {
            reaction: name,
            ...(mine ? { flags: StyleFlags.Bold, fg: "textLink.foreground" } : {}),
        }),
    );
    if (replyCount > 0) {
        chips.push(glyphs(`↳\u00A0${replyCount}\u00A0${replies(replyCount)}`, { fg: "textLink.foreground" }));
    }
    return chips.flatMap((chip, index) => (index === 0 ? chip : [...indent(2), ...chip]));
}

function replies(count: number): string {
    const form = new Intl.PluralRules("ru").select(count);
    return form === "one" ? "ответ" : form === "few" ? "ответа" : "ответов";
}

function textLines(text: readonly Glyph[], width: number): Line[] {
    return wrap(text, width).map((line) => ({ glyphs: line }));
}

function indented(lines: readonly Line[]): Line[] {
    return lines.map((line) => ({ ...line, glyphs: [...indent(GUTTER), ...line.glyphs] }));
}

function indent(width: number): Glyph[] {
    return glyphs(" ".repeat(width));
}

/** Место под картинку: в пропорциях, не больше естественного размера и `IMAGE_MAX`. */
function imageBox(image: ImageRef, available: number): CellBox {
    const { width, height } =
        image.width === null || image.height === null ? UNKNOWN_SIZE : { width: image.width, height: image.height };
    const columns = width / CELL_PIXELS.width;
    const rows = height / CELL_PIXELS.height;
    const scale = Math.min(1, IMAGE_MAX.columns / columns, available / columns, IMAGE_MAX.rows / rows);
    return { columns: Math.max(1, Math.round(columns * scale)), rows: Math.max(1, Math.round(rows * scale)) };
}

function paintPicture(
    context: RenderContext,
    picture: ImageCells,
    left: number,
    top: number,
    box: CellBox,
    firstRow: number,
    palette: FeedPalette,
): void {
    for (let y = 0; y < box.rows; y++) {
        for (let x = 0; x < box.columns; x++) {
            const { char, fg, bg } = picture(x, firstRow + y);
            context.setCell(left + x, top + y, {
                char,
                fg,
                bg: bg ?? palette.background,
                style: StyleFlags.None,
                width: 1,
            });
        }
    }
}

/** Рамка на месте картинки, которой ещё нет. */
function emptyPicture({ columns, rows }: CellBox, palette: FeedPalette): ImageCells {
    const fg = palette.resolve("list.deemphasizedForeground");
    return (column, row) => {
        const isSide = column === 0 || column === columns - 1;
        const isEdge = row === 0 || row === rows - 1;
        return { char: isSide && isEdge ? "·" : isSide ? "┊" : isEdge ? "┈" : " ", fg, bg: null };
    };
}

function initials({ id, name }: MessageAuthor): ImageCells {
    const words = name.match(/[\p{Script=Latin}\p{Script=Cyrillic}\p{N}]+/gu) ?? ["?"];
    const letters = words
        .slice(0, 2)
        .map((word) => word.slice(0, 1).toUpperCase())
        .join("");
    const sum = Array.from(id, (char) => char.charCodeAt(0)).reduce((total, code) => total + code, 0);
    const bg = parseHexColor(String(AVATAR_COLORS[sum % AVATAR_COLORS.length]));
    const text = ` ${letters}`;
    return (column, row) => ({ char: (row === 0 ? text[column] : undefined) ?? " ", fg: packRgb(255, 255, 255), bg });
}

/** Адрес уходит в терминал, поэтому только знакомые схемы и только в виде, в котором его собрал `URL`. */
function safeUrl(url: string | undefined): string | null {
    if (!URL.canParse(String(url))) return null;
    const { protocol, href } = new URL(String(url));
    return ["http:", "https:", "mailto:"].includes(protocol) ? href : null;
}

/**
 * Символ, обёрнутый в OSC 8. `tuidom` ссылок не знает, но символ клетки пишет в терминал как есть; `id` склеивает
 * соседние клетки в одну ссылку.
 */
function hyperlink(char: string, url: string): string {
    const sum = Array.from(url).reduce((hash, symbol) => (hash * 31 + symbol.charCodeAt(0)) >>> 0, 7);
    return `\x1b]8;id=${sum.toString(36)};${url}\x1b\\${char}\x1b]8;;\x1b\\`;
}
