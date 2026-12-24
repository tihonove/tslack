import { BoxConstraints, Size } from "@tuidom/core/common/geometryPromitives";
import { StyleFlags } from "@tuidom/core/common/styleFlags";
import type { TUIEventBase } from "@tuidom/core/dom/events/tuiEventBase";
import { TUIMouseEvent } from "@tuidom/core/dom/events/tuiMouseEvent";
import { type RenderContext, TUIElement } from "@tuidom/core/dom/tuiElement";
import { InputElement } from "@tuidom/elements/inputbox/inputElement";
import { VFlexElement, vflexFixed } from "@tuidom/elements/layout/vFlexElement";

import type { EmojiChoice, Reaction } from "../protocol/Protocol.ts";

import { dim, type Glyph, glyphs, widthOf } from "./Glyphs.ts";

interface Row extends EmojiChoice {
    /** Такая реакция на сообщении уже есть. */
    readonly reaction: Reaction | undefined;
}

const WIDTH = 36;
const ROWS = 8;
/** Имена эмодзи начинаются здесь: до них – сам символ. */
const NAME_COLUMN = 4;

/** Выбор реакции: поле поиска и подходящие эмодзи. Стоящая моя реакция отмечена, повторный выбор её снимает. */
export class ReactionPicker extends VFlexElement {
    public static readonly size = new Size(WIDTH, ROWS + 1);

    public readonly input = new InputElement();

    private readonly reactions: readonly Reaction[];
    private readonly find: (query: string) => Promise<readonly EmojiChoice[]>;
    private readonly list: EmojiListElement;

    /** `choose` – поставить или снять реакцию с этим именем. */
    public constructor(
        reactions: readonly Reaction[],
        find: (query: string) => Promise<readonly EmojiChoice[]>,
        choose: (name: string, on: boolean) => void,
    ) {
        super();
        this.reactions = reactions;
        this.find = find;
        this.list = new EmojiListElement(({ name, reaction }) =>
            choose(reaction?.name ?? name, reaction?.mine !== true),
        );
        this.style = { fg: "menu.foreground", bg: "menu.background" };
        this.input.placeholder = "Реакция: имя эмодзи";
        this.input.onChange = () => void this.search();
        this.input.addEventListener("keydown", (event) => {
            if (event.key === "ArrowUp") this.list.move(-1);
            if (event.key === "ArrowDown") this.list.move(1);
            if (event.key === "Enter") this.list.pick();
            // Фокус остаётся в поле: больше ему идти некуда.
            if (event.key === "Tab") event.preventDefault();
        });
        this.addChild(this.input, { width: "fill", height: vflexFixed(1) });
        this.addChild(this.list, { width: "fill", height: vflexFixed(ROWS) });
        void this.search();
    }

    public override getMaxIntrinsicWidth(): number {
        return WIDTH;
    }

    protected override performLayout(constraints: BoxConstraints): Size {
        return super.performLayout(BoxConstraints.tight(constraints.constrain(ReactionPicker.size)));
    }

    private async search(): Promise<void> {
        const query = this.input.inputState.value;
        const found = await this.find(query);
        // Пока ждали, набрали дальше.
        if (query !== this.input.inputState.value) return;
        const isPresent = ({ emoji }: EmojiChoice): boolean =>
            this.reactions.some((reaction) => reaction.emoji === emoji);
        const choices =
            query === "" ? [...this.reactions, ...found.filter((choice) => !isPresent(choice))] : [...found];
        this.list.show(
            choices.slice(0, ROWS).map(({ name, emoji }) => ({
                name,
                emoji,
                reaction: this.reactions.find((reaction) => reaction.emoji === emoji),
            })),
        );
    }
}

class EmojiListElement extends TUIElement {
    private readonly choose: (row: Row) => void;
    /** `null` – ответа ещё не было. */
    private rows: readonly Row[] | null = null;
    private selected = 0;

    public constructor(choose: (row: Row) => void) {
        super();
        this.choose = choose;
    }

    public show(rows: readonly Row[]): void {
        this.rows = rows;
        this.selected = 0;
        this.markDirty();
    }

    public move(step: 1 | -1): void {
        this.select(this.selected + step);
    }

    public pick(index = this.selected): void {
        const row = this.rows?.[index];
        if (row !== undefined) this.choose(row);
    }

    public override render(context: RenderContext): void {
        const { fg, bg } = this.resolvedStyle;
        const { width } = this.layoutSize;
        const lines = this.rows?.length === 0 ? [dim(" Ничего не нашлось")] : (this.rows ?? []).map(rowGlyphs);
        for (const [y, line] of lines.entries()) {
            const isSelected = y === this.selected && this.rows?.length !== 0;
            const background = isSelected ? this.styleVar("menu.selectionBackground") : bg;
            const padding = glyphs(" ".repeat(Math.max(0, width - widthOf(line))));
            let x = 0;
            for (const glyph of [...line, ...padding]) {
                const { flags = StyleFlags.None } = glyph.style;
                context.setCell(x, y, { char: glyph.char, fg, bg: background, style: flags, width: glyph.width });
                x += glyph.width;
            }
        }
    }

    protected override performDefaultAction(event: TUIEventBase): void {
        if (event instanceof TUIMouseEvent && event.type === "mousemove") this.select(event.localY);
        if (event instanceof TUIMouseEvent && event.type === "click") this.pick(event.localY);
    }

    private select(index: number): void {
        if (this.rows?.[index] === undefined) return;
        this.selected = index;
        this.markDirty();
    }
}

function rowGlyphs({ name, emoji, reaction }: Row): Glyph[] {
    const code = `:${name}:`;
    const symbol = glyphs(emoji === code ? "" : ` ${emoji}`);
    const count = reaction === undefined ? [] : dim(`  ${reaction.count}${reaction.mine ? " ✓" : ""}`);
    return [...symbol, ...glyphs(" ".repeat(NAME_COLUMN - widthOf(symbol))), ...glyphs(code), ...count];
}
