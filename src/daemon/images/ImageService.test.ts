import sharp from "sharp";
import { afterEach, beforeEach, expect, test, vi } from "vitest";

import type { DaemonClient } from "../../client/DaemonClient.ts";
import type { ImageFormat } from "../../protocol/Protocol.ts";
import { TestDaemon } from "../../testing/TestDaemon.ts";

const URL = "https://files.slack.com/1.png";

let daemon: TestDaemon;
let client: DaemonClient;

beforeEach(async () => {
    daemon = await TestDaemon.start();
    client = await daemon.signIn();
    // Слева красная половина, справа прозрачная.
    const red = await sharp({ create: { width: 10, height: 20, channels: 4, background: "#ff0000" } })
        .png()
        .toBuffer();
    const image = sharp({ create: { width: 20, height: 20, channels: 4, background: "#00000000" } });
    daemon.slack.images.set(
        URL,
        await image
            .composite([{ input: red, left: 0, top: 0 }])
            .png()
            .toBuffer(),
    );
});

afterEach(async () => {
    await daemon[Symbol.asyncDispose]();
});

async function load(width: number, height: number, format: ImageFormat, url = URL): Promise<Buffer> {
    const { data } = await client.call("image.load", { url, width, height, format });
    return Buffer.from(data, "base64");
}

test("pixels are exactly the requested size, three bytes each", async () => {
    const pixels = await load(4, 2, "pixels");

    expect(pixels).toHaveLength(4 * 2 * 3);
    expect([...pixels.subarray(0, 3)]).toEqual([255, 0, 0]);
    expect([...pixels.subarray(9, 12)]).toEqual([0, 0, 0]);
});

test("the whole image is squeezed into the size, nothing is cut off", async () => {
    const red = await sharp({ create: { width: 20, height: 5, channels: 3, background: "#ff0000" } })
        .png()
        .toBuffer();
    const image = sharp({ create: { width: 20, height: 20, channels: 3, background: "#000000" } });
    daemon.slack.images.set(
        "top",
        await image
            .composite([{ input: red, left: 0, top: 0 }])
            .png()
            .toBuffer(),
    );

    expect((await load(8, 4, "pixels", "top"))[0]).toBeGreaterThan(200);
});

test("a grey image has three channels too", async () => {
    const grey = sharp({ create: { width: 2, height: 2, channels: 3, background: "#808080" } }).greyscale();
    daemon.slack.images.set("grey", await grey.png().toBuffer());

    expect([...(await load(1, 1, "pixels", "grey"))]).toEqual([128, 128, 128]);
});

test("png keeps transparency", async () => {
    const { format, width, height, hasAlpha } = await sharp(await load(8, 6, "png")).metadata();

    expect({ format, width, height, hasAlpha }).toEqual({ format: "png", width: 8, height: 6, hasAlpha: true });
});

test("the same image is downloaded once until the next login", async () => {
    const download = vi.spyOn(daemon.slack, "download");
    await Promise.all([load(4, 2, "pixels"), load(4, 2, "pixels")]);
    await load(4, 2, "pixels");
    expect(download).toHaveBeenCalledTimes(1);

    await client.call("auth.login", { method: "browser", wait: false, team: null });
    await load(4, 2, "pixels");
    expect(download).toHaveBeenCalledTimes(2);
});

test("keeps the last three hundred, dropping those not asked for the longest", async () => {
    const download = vi.spyOn(daemon.slack, "download");
    for (let width = 1; width <= 300; width++) await load(width, 1, "pixels");
    await load(1, 1, "pixels");
    await load(301, 1, "pixels");
    expect(download).toHaveBeenCalledTimes(301);

    await load(1, 1, "pixels");
    expect(download).toHaveBeenCalledTimes(301);
    await load(2, 1, "pixels");
    expect(download).toHaveBeenCalledTimes(302);
});

test("a failure is reported and not remembered", async () => {
    const image = daemon.slack.images.get(URL) ?? Buffer.alloc(0);
    daemon.slack.images.set(URL, Buffer.from("not an image"));
    await expect(load(4, 2, "png")).rejects.toMatchObject({ code: "image_failed", message: "Картинка не читается" });

    await expect(load(4, 2, "png", "unknown")).rejects.toMatchObject({ code: "image_failed" });

    daemon.slack.images.set(URL, image);

    expect(await load(4, 2, "pixels")).toHaveLength(24);
    expect((await load(4, 2, "png")).length).toBeGreaterThan(0);
});

test("a failure after a new login does not touch the new answer", async () => {
    let fail: (error: Error) => void = () => undefined;
    const download = vi
        .spyOn(daemon.slack, "download")
        .mockImplementationOnce(() => new Promise((_resolve, reject) => (fail = reject)));
    const old = load(4, 2, "pixels");
    await client.call("auth.login", { method: "browser", wait: false, team: null });
    await load(4, 2, "pixels");

    fail(new Error("late"));
    await expect(old).rejects.toThrow("late");
    await load(4, 2, "pixels");

    expect(download).toHaveBeenCalledTimes(2);
});
