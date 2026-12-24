import { beforeEach, expect, test, vi } from "vitest";

import type { IDaemonClient } from "../client/DaemonClient.ts";

import { ImageLoader } from "./ImageLoader.ts";
import type { IGraphics } from "./KittyGraphics.ts";

const BOX = { columns: 2, rows: 1 };
/** 2×2 пикселя: красный, зелёный, синий, белый. */
const PIXELS = Buffer.from("ff000000ff000000ffffffff", "hex").toString("base64");

let requests: unknown[];
let answer: () => Promise<{ data: string }>;
let transmitted: [string, number, number][];
let removed: number[];
let changed: () => void;

const graphics: IGraphics = {
    transmit: (png, columns, rows) => 100 + transmitted.push([png.toString(), columns, rows]),
    remove: (id) => removed.push(id),
};

beforeEach(() => {
    requests = [];
    transmitted = [];
    removed = [];
    changed = vi.fn();
    answer = async () => ({ data: PIXELS });
});

function loader(withGraphics: boolean): ImageLoader {
    const client = {
        call: (_method: string, params: unknown) => {
            requests.push(params);
            return answer();
        },
    };
    const images = new ImageLoader(client as unknown as IDaemonClient, withGraphics ? graphics : null);
    images.onChange(changed);
    return images;
}

async function ready(times = 1): Promise<void> {
    await vi.waitFor(() => expect(changed).toHaveBeenCalledTimes(times));
}

test("without graphics a cell holds two pixels; the image is asked for once", async () => {
    const images = loader(false);
    expect(images.picture("u", BOX)).toBeNull();
    expect(images.picture("u", BOX)).toBeNull();
    await ready();

    const picture = images.picture("u", BOX);

    expect(requests).toEqual([{ url: "u", width: 2, height: 2, format: "pixels" }]);
    expect(picture?.(0, 0)).toEqual({ char: "▀", fg: 0xff0000, bg: 0x0000ff });
    expect(picture?.(1, 0)).toEqual({ char: "▀", fg: 0x00ff00, bg: 0xffffff });
});

test("the second row of cells takes the next two rows of pixels", async () => {
    answer = async () => ({ data: Buffer.from("000001000002000003000004", "hex").toString("base64") });
    const images = loader(false);
    const box = { columns: 1, rows: 2 };
    images.picture("u", box);
    await ready();

    expect(images.picture("u", box)?.(0, 1)).toEqual({ char: "▀", fg: 3, bg: 4 });
});

test("the largest box graphics can address", async () => {
    const images = loader(true);
    images.picture("wide", { columns: 80, rows: 1 });
    images.picture("tall", { columns: 1, rows: 80 });
    await ready(2);

    expect(transmitted).toHaveLength(2);
});

test("with graphics the image is sent to the terminal and cells refer to it", async () => {
    answer = async () => ({ data: Buffer.from("png").toString("base64") });
    const images = loader(true);
    images.picture("u", BOX);
    await ready();

    expect(requests).toEqual([{ url: "u", width: 32, height: 32, format: "png" }]);
    expect(transmitted).toEqual([["png", 2, 1]]);
    expect(images.picture("u", BOX)?.(1, 0)).toEqual({ char: "\u{10EEEE}\u0305\u030D", fg: 101, bg: null });
});

test("half blocks are there even with graphics, and replace it for a box it cannot address", async () => {
    const images = loader(true);
    images.halfBlocks("u", BOX);
    images.picture("wide", { columns: 81, rows: 1 });
    images.picture("tall", { columns: 1, rows: 81 });
    await ready(3);

    expect(transmitted).toEqual([]);
    expect(images.halfBlocks("u", BOX)?.(0, 0).char).toBe("▀");
});

test("a failed image is not asked for again until everything is cleared", async () => {
    answer = () => Promise.reject(new Error("image_failed"));
    const images = loader(false);
    images.picture("u", BOX);
    await new Promise((resolve) => setImmediate(resolve));
    expect(images.picture("u", BOX)).toBeNull();
    expect(requests).toHaveLength(1);

    images.clear();
    images.picture("u", BOX);

    expect(requests).toHaveLength(2);
    expect(changed).not.toHaveBeenCalled();
});

test("clearing removes images from the terminal and drops late answers", async () => {
    const images = loader(true);
    images.picture("u", BOX);
    await ready();
    images.picture("late", BOX);

    images.clear();
    await new Promise((resolve) => setImmediate(resolve));
    images.clear();

    expect(removed).toEqual([101]);
    expect(transmitted).toHaveLength(1);
    expect(changed).toHaveBeenCalledTimes(1);
});

test("images sent while the window was hidden are sent again when it is shown", async () => {
    const images = loader(true);
    images.picture("seen", BOX);
    await ready();
    images.setVisible(false);
    images.setVisible(true);
    expect(removed).toEqual([]);

    images.setVisible(false);
    images.picture("unseen", BOX);
    await ready(2);
    images.setVisible(true);

    expect(removed).toEqual([101, 102]);
    expect(changed).toHaveBeenCalledTimes(3);
    images.setVisible(true);
    expect(changed).toHaveBeenCalledTimes(3);
});
