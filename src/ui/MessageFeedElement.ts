import { type BoxConstraints, Offset, Point, Rect, type Size } from "@tuidom/core/common/geometryPromitives";
import type { TUIEventBase } from "@tuidom/core/dom/events/tuiEventBase";
import { TUIKeyboardEvent } from "@tuidom/core/dom/events/tuiKeyboardEvent";
import { TUIMouseEvent } from "@tuidom/core/dom/events/tuiMouseEvent";
import type { StyleColor } from "@tuidom/core/dom/styles/tuiStyle";
import type { RenderContext } from "@tuidom/core/dom/tuiElement";
import { ScrollableElement, type ScrollViewportInfo } from "@tuidom/elements/scrollbar/scrollableElement";

/** Сообщение ленты. Рисует себя сам в координатах от своего левого верхнего угла. */
export interface FeedItem {
    readonly id: string;
    /** Высота в строках экрана при этой ширине, не меньше одной. */
    height(width: number): number;
    /** Сколько первых строк – отступ и разделитель: подсветка курсора их не закрашивает. */
    margin(width: number): number;
    paint(context: RenderContext, width: number, palette: FeedPalette): void;
}

export interface FeedPalette {
    readonly foreground: number;
    /** Фон сообщения: у того, на котором курсор, он другой. */
    readonly background: number;
    resolve(color: StyleColor): number;
}

/** Место в ленте, которое не сдвигается, когда меняется ширина или содержимое. */
type Anchor = { readonly kind: "end" } | { readonly kind: "item"; readonly id: string; readonly offset: number };

const WHEEL_LINES = 3;
const LONG_ITEM_STEP = 3;
const END: Anchor = { kind: "end" };

/**
 * Лента сообщений. В отличие от `ListViewElement` прокручивается построчно, и сообщение бывает видно частично:
 * высокое не влезает в экран целиком. Стоя в конце, лента остаётся в конце, а в истории – на том же месте.
 *
 * Сообщения – не элементы дерева: `tuidom` требует, чтобы ребёнок помещался внутри родителя.
 */
export class MessageFeedElement extends ScrollableElement {
    private items: readonly FeedItem[] = [];
    /** Верх каждого сообщения; посчитано для ширины `measuredWidth`. */
    private tops: readonly number[] = [];
    private lineCount = 0;
    private measuredWidth = 0;
    /** Высота окна из последней раскладки. `layoutSize` не годится: после `markDirty` он раскладывает ленту заново. */
    private viewportHeight = 0;
    private anchor: Anchor = END;
    private cursor: string | null = null;

    public constructor() {
        super();
        this.focusable = true;
    }

    public get contentHeight(): number {
        return this.lineCount;
    }

    public get contentWidth(): number {
        return this.measuredWidth;
    }

    /** id сообщения под курсором. */
    public get cursorId(): string | null {
        return this.cursor;
    }

    /** Заменяет сообщения. Курсор, стоявший на последнем, переходит на новое последнее. */
    public setItems(items: readonly FeedItem[]): void {
        const wasLast = this.cursor === null || this.cursor === this.items.at(-1)?.id;
        this.items = items;
        if (wasLast || !items.some(({ id }) => id === this.cursor)) this.cursor = items.at(-1)?.id ?? null;
        this.markDirty();
    }

    public scrollToEnd(): void {
        this.anchor = END;
        this.cursor = this.items.at(-1)?.id ?? null;
        this.markDirty();
    }

    public override scrollTo(left: number, top: number): void {
        super.scrollTo(left, top);
        this.dropAnchor();
    }

    public override inspectState(): Record<string, unknown> {
        return { cursor: this.cursor, scrollTop: this.scrollTop, contentHeight: this.contentHeight };
    }

    protected override performLayout(constraints: BoxConstraints): Size {
        this.measure(constraints.maxWidth);
        const { anchor } = this;
        const index = anchor.kind === "end" ? -1 : this.items.findIndex(({ id }) => id === anchor.id);
        // За концом ленты смещение поправит базовый класс.
        this.scrollTop =
            anchor.kind === "end"
                ? this.contentHeight
                : index === -1
                  ? this.scrollTop
                  : this.top(index) + Math.min(anchor.offset, this.itemHeight(index) - 1);
        const size = super.performLayout(constraints);
        this.viewportHeight = size.height;
        return size;
    }

    protected override performDefaultAction(event: TUIEventBase): void {
        if (event instanceof TUIKeyboardEvent && event.type === "keypress") this.handleKey(event);
        else if (event instanceof TUIMouseEvent && event.type === "wheel") this.handleWheel(event);
        else if (event instanceof TUIMouseEvent && event.type === "click") this.handleClick(event);
        else super.performDefaultAction(event);
    }

    protected override renderViewport(context: RenderContext, viewport: ScrollViewportInfo): void {
        const { scrollTop, viewportWidth, viewportHeight } = viewport;
        const { fg, bg } = this.resolvedStyle;
        const clear = (from: number, to: number, background: number): void => {
            for (let y = Math.max(0, from); y < Math.min(viewportHeight, to); y++) {
                for (let x = 0; x < viewportWidth; x++) {
                    context.setCell(x, y, { char: " ", fg, bg: background, style: 0, width: 1 });
                }
            }
        };
        clear(0, viewportHeight, bg);
        for (const [index, item] of this.items.entries()) {
            const top = this.top(index) - scrollTop;
            const height = this.itemHeight(index);
            if (top + height <= 0 || top >= viewportHeight) continue;
            const isCurrent = this.isFocused && item.id === this.cursor;
            const background = isCurrent ? this.styleVar("list.hoverBackground") : bg;
            clear(top + item.margin(viewportWidth), top + height, background);
            const { x, y } = this.globalPosition;
            const visible = context.withClip(new Rect(new Point(x, y), this.layoutSize)).withOffset(new Offset(0, top));
            item.paint(visible, viewportWidth, {
                foreground: fg,
                background,
                resolve: (color) => this.resolveColor(color),
            });
        }
    }

    private handleKey(event: TUIKeyboardEvent): void {
        const page = Math.max(1, this.viewportHeight - 1);
        switch (event.key) {
            case "ArrowUp":
                this.step(-1);
                break;
            case "ArrowDown":
                this.step(1);
                break;
            case "PageUp":
                this.scrollBy(0, -page);
                break;
            case "PageDown":
                this.scrollBy(0, page);
                break;
            case "Home":
                this.scrollTo(0, 0);
                this.moveCursor(0);
                break;
            case "End":
                this.scrollToEnd();
        }
    }

    private handleWheel(event: TUIMouseEvent): void {
        if (event.wheelDirection === "up") this.scrollBy(0, -WHEEL_LINES);
        if (event.wheelDirection === "down") this.scrollBy(0, WHEEL_LINES);
    }

    private handleClick(event: TUIMouseEvent): void {
        const line = this.scrollTop + event.localY;
        const index = this.items.findIndex((_item, candidate) => line < this.top(candidate + 1));
        if (event.button === "left" && index !== -1) this.moveCursor(index);
    }

    /** Шаг стрелки: сначала докрутить текущее сообщение до края, потом перейти к соседнему. */
    private step(direction: 1 | -1): void {
        const viewTop = this.scrollTop;
        const viewBottom = viewTop + this.viewportHeight;
        const current = this.items.findIndex(({ id }) => id === this.cursor);
        if (current === -1) return;

        if (this.top(current) >= viewBottom || this.top(current + 1) <= viewTop) {
            // Курсор остался за экраном после колеса: возвращаем его туда, куда смотрит человек.
            const index =
                direction === 1
                    ? this.items.findIndex((_item, candidate) => this.top(candidate + 1) > viewTop)
                    : this.items.findLastIndex((_item, candidate) => this.top(candidate) < viewBottom);
            this.moveCursor(Math.max(0, index));
            return;
        }

        const hidden = direction === 1 ? this.top(current + 1) - viewBottom : viewTop - this.top(current);
        if (hidden > 0) {
            this.scrollBy(0, direction * Math.min(hidden, LONG_ITEM_STEP));
            return;
        }
        const next = current + direction;
        if (next < 0 || next >= this.items.length) return;
        this.moveCursor(next);
        this.reveal(next, direction);
    }

    /** Показывает сообщение целиком, а высокое – с того края, с которого к нему пришли. */
    private reveal(index: number, direction: 1 | -1): void {
        const height = this.viewportHeight;
        const alignTop = this.top(index);
        const alignBottom = this.top(index + 1) - height;
        const [low, high] = [Math.min(alignTop, alignBottom), Math.max(alignTop, alignBottom)];
        if (this.itemHeight(index) > height) this.scrollTo(0, direction === 1 ? low : high);
        else this.scrollTo(0, Math.min(high, Math.max(low, this.scrollTop)));
    }

    private moveCursor(index: number): void {
        this.cursor = this.items[index]?.id ?? null;
        this.markDirty();
    }

    private dropAnchor(): void {
        const isAtEnd = this.scrollTop + this.viewportHeight >= this.lineCount;
        const index = this.items.findIndex((_item, candidate) => this.scrollTop < this.top(candidate + 1));
        const item = isAtEnd ? undefined : this.items[index];
        this.anchor =
            item === undefined ? END : { kind: "item", id: item.id, offset: this.scrollTop - this.top(index) };
    }

    private measure(width: number): void {
        this.lineCount = 0;
        this.tops = this.items.map((item) => {
            const top = this.lineCount;
            this.lineCount += item.height(width);
            return top;
        });
        this.measuredWidth = width;
    }

    /** Верх сообщения, а для номера за последним – конец ленты. */
    private top(index: number): number {
        return this.tops[index] ?? this.lineCount;
    }

    private itemHeight(index: number): number {
        return this.top(index + 1) - this.top(index);
    }
}
