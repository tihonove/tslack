import { segmentGraphemes } from "@tuidom/core/common/segmentGraphemes";
import { StyleFlags } from "@tuidom/core/common/styleFlags";
import { getGraphemeDisplayWidth } from "@tuidom/core/common/unicodeWidth";
import type { StyleColor } from "@tuidom/core/dom/styles/tuiStyle";

export interface GlyphStyle {
    /** `StyleFlags`. */
    readonly flags?: number;
    readonly fg?: StyleColor;
    readonly bg?: StyleColor;
    readonly url?: string;
    /** Символ принадлежит реакции с этим именем. */
    readonly reaction?: string;
}

/** Один символ на экране. */
export interface Glyph {
    readonly char: string;
    readonly width: number;
    readonly style: GlyphStyle;
}

const DIM: GlyphStyle = { flags: StyleFlags.Dim };
const TAB = "    ";

/** Управляющие символы, кроме перевода строки, и невидимые: нулевой ширины и меняющие направление письма. */
const UNSAFE = /(?!\n)\p{Cc}|[\u00AD\u200B\u200E\u200F\u202A-\u202E\u2060\u2066-\u2069\uFEFF]/gu;

/** Текст → символы. Текст чужой: последовательность из него не должна попасть в терминал. */
export function glyphs(text: string, style: GlyphStyle = {}): Glyph[] {
    const safe = text.replaceAll("\t", TAB).replace(UNSAFE, "");
    return Array.from(segmentGraphemes(safe), ({ segment }) => ({
        char: segment,
        width: getGraphemeDisplayWidth(segment),
        style,
    }));
}

export function dim(text: string): Glyph[] {
    return glyphs(text, DIM);
}

export function widthOf(line: readonly Glyph[]): number {
    return line.reduce((sum, { width }) => sum + width, 0);
}

/** Перенос по словам; слово длиннее строки рвётся по её краю. */
export function wrap(text: readonly Glyph[], width: number): Glyph[][] {
    const lines: Glyph[][] = [];
    let line: Glyph[] = [];
    for (const glyph of text) {
        if (glyph.char === "\n") {
            lines.push(line);
            line = [];
            continue;
        }
        const overflows = (): boolean => line.length > 0 && widthOf(line) + glyph.width > width;
        if (glyph.char === " " && overflows()) {
            // Пробел на краю остаётся за ним: новая строка с него не начинается.
            lines.push(line);
            line = [];
            continue;
        }
        while (overflows()) {
            const space = line.findLastIndex(({ char }) => char === " ");
            const rest = line.splice(space === -1 ? line.length : space + 1);
            lines.push(line);
            line = rest;
        }
        line.push(glyph);
    }
    lines.push(line);
    return lines;
}
