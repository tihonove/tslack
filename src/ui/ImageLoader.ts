import { packRgb } from "@tuidom/core/common/colorUtils";

import type { IDaemonClient } from "../client/DaemonClient.ts";
import type { ImageFormat } from "../protocol/Protocol.ts";

import { type IGraphics, MAX_PLACEHOLDERS, placeholder } from "./KittyGraphics.ts";

/** Клетка картинки. `bg: null` – фон сообщения. */
export interface ImageCell {
    readonly char: string;
    readonly fg: number;
    readonly bg: number | null;
}

/** Готовая картинка: что рисовать в каждой клетке. */
export type ImageCells = (column: number, row: number) => ImageCell;

export interface CellBox {
    readonly columns: number;
    readonly rows: number;
}

/** Сколько пикселей картинки приходится на клетку в графике терминала: хватает и для экранов высокой плотности. */
const CELL_WIDTH = 16;
const CELL_HEIGHT = 32;

/**
 * Картинки для ленты: графикой терминала, а без неё полублоками. Загрузка начинается, когда картинку впервые
 * просят нарисовать, поэтому невидимые не грузятся.
 */
export class ImageLoader {
    /** `null` – ещё грузится или не загрузилась. */
    private readonly images = new Map<string, ImageCells | null>();
    /** Чем убрать из терминала каждую переданную картинку. */
    private readonly removals = new Set<() => void>();
    private readonly listeners = new Set<() => void>();
    private readonly client: IDaemonClient;
    private readonly graphics: IGraphics | null;
    private generation = 0;
    private isVisible = true;
    private hasUnseen = false;

    public constructor(client: IDaemonClient, graphics: IGraphics | null) {
        this.client = client;
        this.graphics = graphics;
    }

    /** Картинка загрузилась. */
    public onChange(listener: () => void): void {
        this.listeners.add(listener);
    }

    /** `null`, пока картинки нет. */
    public picture(url: string, box: CellBox): ImageCells | null {
        const { graphics } = this;
        const fits = box.columns <= MAX_PLACEHOLDERS && box.rows <= MAX_PLACEHOLDERS;
        if (graphics === null || !fits) return this.halfBlocks(url, box);
        return this.image(
            url,
            box,
            "png",
            { width: box.columns * CELL_WIDTH, height: box.rows * CELL_HEIGHT },
            (png) => {
                const id = graphics.transmit(png, box.columns, box.rows);
                this.removals.add(() => graphics.remove(id));
                this.hasUnseen ||= !this.isVisible;
                return (column, row) => ({ char: placeholder(column, row), fg: id, bg: null });
            },
        );
    }

    /** То же, но всегда полублоками: два пикселя на клетку. */
    public halfBlocks(url: string, box: CellBox): ImageCells | null {
        const width = box.columns;
        return this.image(url, box, "pixels", { width, height: box.rows * 2 }, (pixels) => {
            const color = (x: number, y: number): number => {
                const [red = 0, green = 0, blue = 0] = pixels.subarray((y * width + x) * 3);
                return packRgb(red, green, blue);
            };
            return (column, row) => ({ char: "▀", fg: color(column, row * 2), bg: color(column, row * 2 + 1) });
        });
    }

    /** Забывает всё, в том числе неудачи: при следующей отрисовке картинки загрузятся и передадутся заново. */
    public clear(): void {
        // Stryker disable next-line UpdateOperator: важно только, что число другое
        this.generation++;
        this.images.clear();
        this.hasUnseen = false;
        for (const remove of this.removals) remove();
        this.removals.clear();
    }

    /** Скрытому окну tmux картинки не передаёт: полученное за это время загружается заново, когда окно видно. */
    public setVisible(isVisible: boolean): void {
        this.isVisible = isVisible;
        if (!isVisible || !this.hasUnseen) return;
        this.clear();
        this.changed();
    }

    private image(
        url: string,
        box: CellBox,
        format: ImageFormat,
        size: { readonly width: number; readonly height: number },
        prepare: (data: Buffer) => ImageCells,
    ): ImageCells | null {
        const key = `${format} ${box.columns}x${box.rows} ${url}`;
        const known = this.images.get(key);
        if (known !== undefined) return known;
        this.images.set(key, null);
        const { generation } = this;
        this.client.call("image.load", { url, ...size, format }).then(
            ({ data }) => {
                if (generation !== this.generation) return;
                this.images.set(key, prepare(Buffer.from(data, "base64")));
                this.changed();
            },
            () => undefined, // На месте картинки остаётся рамка, имя файла и ссылка видны и так.
        );
        return null;
    }

    private changed(): void {
        for (const listener of this.listeners) listener();
    }
}
