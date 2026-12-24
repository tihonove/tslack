// Имена эмодзи Slack: таблица из пакета `emojibase-data` (MIT), сам он весит 50 МБ.
import type { EmojiChoice } from "../../protocol/Protocol.ts";

import table from "./SlackEmoji.json" with { type: "json" };

const SYMBOLS = new Map(
    Object.entries(table).flatMap(([codes, names]) => [names].flat().map((name) => [name, toSymbol(codes)] as const)),
);
const SKIN_TONES = ["\u{1F3FB}", "\u{1F3FC}", "\u{1F3FD}", "\u{1F3FE}", "\u{1F3FF}"];

const POPULAR = ["+1", "heart", "joy", "tada", "eyes", "white_check_mark", "pray", "fire"];
const FOUND_LIMIT = 8;

/** Имя без двоеточий, у жестов – с `::skin-tone-2…6`. `null` – не из стандартного набора. */
export function emojiSymbol(name: string): string | null {
    const [base, tone] = name.split("::skin-tone-");
    const symbol = SYMBOLS.get(String(base));
    if (symbol === undefined) return null;
    const modifier = SKIN_TONES[Number(tone) - 2];
    if (modifier === undefined) return symbol;
    const [first, ...rest] = symbol;
    return [first, modifier, ...rest.filter((char, index) => index > 0 || char !== "\uFE0F")].join("");
}

/** Символ, а если его нет – имя в двоеточиях, как его набирают в Slack. */
export function emojiText(name: string): string {
    return emojiSymbol(name) ?? `:${name}:`;
}

export function popularEmoji(): EmojiChoice[] {
    return POPULAR.map(choice);
}

/** Поиск по куску имени: сначала по началу имени, потом слова в нём; из равных – короче, так что точное всегда первое. */
export function searchEmoji(query: string, custom: readonly string[]): EmojiChoice[] {
    const wanted = comparable(query.toLowerCase());
    const found = [...SYMBOLS.keys(), ...custom]
        .map((name) => ({ name, rank: rankOf(comparable(name), wanted) }))
        .filter(({ rank }) => rank < Infinity)
        .sort((left, right) => left.rank - right.rank || left.name.length - right.name.length)
        .map(({ name }) => choice(name));
    // У одного символа бывает несколько имён: `+1` и `thumbsup`.
    return found
        .filter(({ emoji }, index) => found.findIndex((other) => other.emoji === emoji) === index)
        .slice(0, FOUND_LIMIT);
}

function choice(name: string): EmojiChoice {
    return { name, emoji: emojiText(name) };
}

function comparable(name: string): string {
    return name.replaceAll(/[\s-]+/g, "_");
}

function rankOf(name: string, wanted: string): number {
    if (name.startsWith(wanted)) return 1;
    if (name.includes(`_${wanted}`)) return 2;
    return name.includes(wanted) ? 3 : Infinity;
}

function toSymbol(codes: string): string {
    const symbol = String.fromCodePoint(...codes.split("-").map((code) => parseInt(code, 16)));
    // Без FE0F терминал рисует такие символы узкими и чёрно-белыми.
    return /\p{Emoji_Presentation}|../u.test(symbol) ? symbol : `${symbol}\uFE0F`;
}
