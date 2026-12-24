/** Графика терминала. Картинка передаётся один раз, а место на экране ей держат обычные символы. */
export interface IGraphics {
    /** Передаёт PNG, который займёт `columns`×`rows` клеток. Возвращает номер картинки. */
    transmit(png: Buffer, columns: number, rows: number): number;
    /** Терминал забывает картинку. */
    remove(id: number): void;
}

export interface EscapeWriter {
    /** Пишет в терминал в обход tmux. */
    writeOscSequence(sequence: string): void;
}

/** Больше символов-заполнителей по одной стороне картинки не бывает. */
export const MAX_PLACEHOLDERS = 80;

const CHUNK = 4096;
const PLACEHOLDER = "\u{10EEEE}";
/** Начало таблицы kitty `rowcolumn-diacritics.txt`: номер строки или столбца записан диакритическим знаком. */
const DIACRITICS = (
    "0305 030D 030E 0310 0312 033D 033E 033F 0346 034A 034B 034C 0350 0351 0352 0357 " +
    "035B 0363 0364 0365 0366 0367 0368 0369 036A 036B 036C 036D 036E 036F 0483 0484 " +
    "0485 0486 0487 0592 0593 0594 0595 0597 0598 0599 059C 059D 059E 059F 05A0 05A1 " +
    "05A8 05A9 05AB 05AC 05AF 05C4 0610 0611 0612 0613 0614 0615 0616 0617 0657 0658 " +
    "0659 065A 065B 065D 065E 06D6 06D7 06D8 06D9 06DA 06DB 06DC 06DF 06E0 06E1 06E2"
)
    .split(" ")
    .map((code) => String.fromCodePoint(parseInt(code, 16)));

/**
 * Протокол графики Kitty с символами-заполнителями (Unicode placeholders): tmux видит в них текст, поэтому
 * картинка прокручивается, обрезается и пропадает вместе с ним.
 */
export class KittyGraphics implements IGraphics {
    private readonly writer: EscapeWriter;
    private nextId: number;

    /** `firstId` – с какого номера считать: картинки всех окон одного терминала лежат вместе. */
    public constructor(writer: EscapeWriter, firstId: number) {
        this.writer = writer;
        this.nextId = firstId;
    }

    public transmit(png: Buffer, columns: number, rows: number): number {
        const id = this.nextId++;
        const data = png.toString("base64");
        for (let start = 0; start < data.length; start += CHUNK) {
            const more = start + CHUNK < data.length ? 1 : 0;
            const header = start === 0 ? `a=T,U=1,f=100,q=2,i=${id},c=${columns},r=${rows},m=${more}` : `q=2,m=${more}`;
            this.writer.writeOscSequence(`\x1b_G${header};${data.slice(start, start + CHUNK)}\x1b\\`);
        }
        return id;
    }

    public remove(id: number): void {
        this.writer.writeOscSequence(`\x1b_Ga=d,d=I,q=2,i=${id}\x1b\\`);
    }
}

/** Символ клетки картинки. Номер самой картинки – в цвете символа. */
export function placeholder(column: number, row: number): string {
    return `${PLACEHOLDER}${String(DIACRITICS[row])}${String(DIACRITICS[column])}`;
}

/** Номер помещается в 24-битный цвет; случайное начало разводит окна. */
export function randomImageId(): number {
    return 0x10000 + Math.floor(Math.random() * 0xe00000);
}
