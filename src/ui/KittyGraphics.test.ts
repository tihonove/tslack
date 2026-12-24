import { expect, test, vi } from "vitest";

import { KittyGraphics, placeholder, randomImageId } from "./KittyGraphics.ts";

test("sends an image in chunks and gives every image its own number", () => {
    const written: string[] = [];
    const graphics = new KittyGraphics({ writeOscSequence: (sequence) => written.push(sequence) }, 70000);
    const png = Buffer.alloc(3072 * 2 + 3, 1);

    expect(graphics.transmit(png, 40, 10)).toBe(70000);
    expect(graphics.transmit(Buffer.alloc(3072), 1, 1)).toBe(70001);

    const data = png.toString("base64");
    expect(written).toEqual([
        `\x1b_Ga=T,U=1,f=100,q=2,i=70000,c=40,r=10,m=1;${data.slice(0, 4096)}\x1b\\`,
        `\x1b_Gq=2,m=1;${data.slice(4096, 8192)}\x1b\\`,
        "\x1b_Gq=2,m=0;AQEB\x1b\\",
        `\x1b_Ga=T,U=1,f=100,q=2,i=70001,c=1,r=1,m=0;${"A".repeat(4096)}\x1b\\`,
    ]);
});

test("removes an image", () => {
    const written: string[] = [];
    new KittyGraphics({ writeOscSequence: (sequence) => written.push(sequence) }, 1).remove(70000);

    expect(written).toEqual(["\x1b_Ga=d,d=I,q=2,i=70000\x1b\\"]);
});

test("a cell carries its row and column as diacritics", () => {
    expect(placeholder(0, 0)).toBe("\u{10EEEE}\u0305\u0305");
    expect(placeholder(2, 1)).toBe("\u{10EEEE}\u030D\u030E");
    expect(placeholder(79, 0)).toBe("\u{10EEEE}\u0305\u06E2");
});

test("an image number is a colour, different in every window", () => {
    const random = vi.spyOn(Math, "random").mockReturnValue(0);
    expect(randomImageId()).toBe(0x010000);
    random.mockReturnValue(0.5);
    expect(randomImageId()).toBe(0x710000);
    random.mockRestore();
});
