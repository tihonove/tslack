// Имена эмодзи Slack: таблица из пакета `emojibase-data` (MIT), сам он весит 50 МБ.
import table from "./SlackEmoji.json" with { type: "json" };

const SYMBOLS = new Map(
    Object.entries(table).flatMap(([codes, names]) => [names].flat().map((name) => [name, toSymbol(codes)] as const)),
);
const SKIN_TONES = ["\u{1F3FB}", "\u{1F3FC}", "\u{1F3FD}", "\u{1F3FE}", "\u{1F3FF}"];

/** Имя без двоеточий, у жестов – с `::skin-tone-2…6`. `null` – не из стандартного набора. */
export function emojiSymbol(name: string): string | null {
    const [base = "", tone] = name.split("::skin-tone-");
    const symbol = SYMBOLS.get(base);
    if (symbol === undefined) return null;
    const modifier = SKIN_TONES[Number(tone) - 2];
    if (modifier === undefined) return symbol;
    const [first = "", ...rest] = symbol;
    return [first, modifier, ...rest.filter((char, index) => index > 0 || char !== "\uFE0F")].join("");
}

/** Символ, а если его нет – имя в двоеточиях, как его набирают в Slack. */
export function emojiText(name: string): string {
    return emojiSymbol(name) ?? `:${name}:`;
}

function toSymbol(codes: string): string {
    const symbol = String.fromCodePoint(...codes.split("-").map((code) => parseInt(code, 16)));
    // Без FE0F терминал рисует такие символы узкими и чёрно-белыми.
    return /^\p{Emoji_Presentation}|..|\uFE0F/u.test(symbol) ? symbol : `${symbol}\uFE0F`;
}
