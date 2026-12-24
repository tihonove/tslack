import { type BoxConstraints, Offset, Rect, type Size } from "@tuidom/core/common/geometryPromitives";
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
    /** Фон строк из `margin`: ни курсор, ни мышь их не подсвечивают. */
    readonly marginBackground: number;
    resolve(color: StyleColor): number;
}

/** Место в ленте, которое не сдвигается, когда меняется ширина или содержимое. */
interface Anchor {
    readonly id: string;
    readonly offset: number;
}

const WHEEL_LINES = 3;
const LONG_ITEM_STEP = 3;

/**
 * Лента сообщений. В отличие от `ListViewElement` прокручивается построчно, и сообщение бывает видно частично:
 * высокое не влезает в экран целиком. Стоя в конце, лента остаётся в конце, а в истории – на том же месте.
 *
 * Сообщения – не элементы дерева: `tuidom` требует, чтобы ребёнок помещался внутри родителя.
 */
export class MessageFeedElement extends ScrollableElement {
    /** Клик по сообщению; координаты – в клетках от его левого верхнего угла. */
    public onItemClick: ((id: string, x: number, y: number) => void) | null = null;

    private items: readonly FeedItem[] = [];
    /** Верх каждого сообщения; посчитано для ширины `measuredWidth`. */
    // Stryker disable next-line ArrayDeclaration: первая же раскладка считает заново
    private tops: readonly number[] = [];
    private lineCount = 0;
    private measuredWidth = 0;
    /** Высота окна из последней раскладки. `layoutSize` не годится: после `markDirty` он раскладывает ленту заново. */
    private viewportHeight = 0;
    /** `null` – лента стоит в конце. */
    private anchor: Anchor | null = null;
    private cursor: string | null = null;
    /** Строка окна под мышью. Не id сообщения: при прокрутке под неподвижную мышь приезжает другое. */
    private pointerY: number | null = null;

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

    /** Первая и последняя строки сообщения под курсором – видимые, в координатах ленты. */
    public get cursorRows(): { readonly top: number; readonly bottom: number } {
        const index = this.items.findIndex(({ id }) => id === this.cursor);
        const onScreen = (line: number): number =>
            Math.max(0, Math.min(this.viewportHeight - 1, line - this.scrollTop));
        return { top: onScreen(this.top(index)), bottom: onScreen(this.top(index + 1) - 1) };
    }

    /** Заменяет сообщения. Курсор, стоявший на последнем, переходит на новое последнее. */
    public setItems(items: readonly FeedItem[]): void {
        const wasLast = this.cursor === this.items.at(-1)?.id;
        this.items = items;
        if (wasLast || !items.some(({ id }) => id === this.cursor)) this.cursor = items.at(-1)?.id ?? null;
        this.markDirty();
    }

    public scrollToEnd(): void {
        this.anchor = null;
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
        if (this.anchor === null) {
            this.scrollTop = this.lineCount;
        } else {
            const { id, offset } = this.anchor;
            const index = this.items.findIndex((item) => item.id === id);
            // Сообщение исчезло – остаёмся на той же строке; за концом ленты её поправит базовый класс.
            if (index !== -1) this.scrollTop = this.top(index) + Math.min(offset, this.itemHeight(index) - 1);
        }
        const size = super.performLayout(constraints);
        this.viewportHeight = size.height;
        return size;
    }

    protected override performDefaultAction(event: TUIEventBase): void {
        if (event instanceof TUIKeyboardEvent && event.type === "keypress") this.handleKey(event);
        else if (event instanceof TUIMouseEvent && event.type === "wheel") this.handleWheel(event);
        else if (event instanceof TUIMouseEvent && event.type === "click") this.handleClick(event);
        else if (event instanceof TUIMouseEvent && event.type === "mousemove") this.pointAt(event.localY);
        else if (event instanceof TUIMouseEvent && event.type === "mouseleave") this.pointAt(null);
        else super.performDefaultAction(event);
    }

    protected override renderViewport(context: RenderContext, viewport: ScrollViewportInfo): void {
        const { scrollTop, viewportWidth, viewportHeight } = viewport;
        const { fg, bg } = this.resolvedStyle;
        const clipped = context.withClip(new Rect(this.globalPosition, this.layoutSize));
        const hovered = this.hoveredIndex();
        const blank = " ".repeat(viewportWidth);
        for (const [index, item] of this.items.entries()) {
            const top = this.top(index) - scrollTop;
            const height = this.itemHeight(index);
            // Невидимое не рисуем: рисование запрашивает картинки.
            if (top + height <= 0 || top >= viewportHeight) continue;
            const background =
                this.isFocused && item.id === this.cursor
                    ? this.styleVar("list.inactiveSelectionBackground")
                    : index === hovered
                      ? this.styleVar("list.hoverBackground")
                      : bg;
            const visible = clipped.withOffset(new Offset(0, top));
            for (let y = item.margin(viewportWidth); y < height; y++) {
                visible.drawText(0, y, blank, { fg, bg: background });
            }
            item.paint(visible, viewportWidth, {
                foreground: fg,
                background,
                marginBackground: bg,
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
        const index = this.indexAt(event.localY);
        const item = this.items[index];
        if (event.button !== "left" || item === undefined) return;
        this.moveCursor(index);
        this.onItemClick?.(item.id, event.localX, this.scrollTop + event.localY - this.top(index));
    }

    private pointAt(y: number | null): void {
        const before = this.hoveredIndex();
        this.pointerY = y;
        // Мышь шлёт событие на каждую клетку, а перерисовать надо только при переходе на другое сообщение.
        if (this.hoveredIndex() !== before) this.markDirty();
    }

    private hoveredIndex(): number {
        return this.pointerY === null ? -1 : this.indexAt(this.pointerY);
    }

    /** Сообщение на строке окна; ниже последнего – -1. */
    private indexAt(y: number): number {
        const line = this.scrollTop + y;
        return this.items.findIndex((_item, candidate) => line < this.top(candidate + 1));
    }

    /** Шаг стрелки: сначала докрутить текущее сообщение до края, потом перейти к соседнему. */
    private step(direction: 1 | -1): void {
        const viewTop = this.scrollTop;
        const viewBottom = viewTop + this.viewportHeight;
        const current = this.items.findIndex(({ id }) => id === this.cursor);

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
        this.reveal(next);
    }

    /** Показывает сообщение целиком, а высокое – с того края, с которого к нему пришли. */
    private reveal(index: number): void {
        const alignTop = this.top(index);
        const alignBottom = this.top(index + 1) - this.viewportHeight;
        const nearest = Math.max(Math.min(alignTop, alignBottom), this.scrollTop);
        this.scrollTo(0, Math.min(Math.max(alignTop, alignBottom), nearest));
    }

    private moveCursor(index: number): void {
        this.cursor = this.items[index]?.id ?? null;
        this.markDirty();
    }

    private dropAnchor(): void {
        const isAtEnd = this.scrollTop + this.viewportHeight >= this.lineCount;
        const index = this.items.findIndex((_item, candidate) => this.scrollTop < this.top(candidate + 1));
        const item = isAtEnd ? undefined : this.items[index];
        this.anchor = item === undefined ? null : { id: item.id, offset: this.scrollTop - this.top(index) };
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
