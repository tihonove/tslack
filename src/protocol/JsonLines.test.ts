import { once } from "node:events";

import { expect, test, vi } from "vitest";

import { SocketPair } from "../testing/SocketPair.ts";

import { JsonLines } from "./JsonLines.ts";
import type { Frame } from "./Protocol.ts";

test("reassembles frames regardless of how the socket cuts them", async () => {
    using pair = await SocketPair.open();
    const frames: Frame[] = [];
    new JsonLines(pair.near, (frame) => frames.push(frame));
    const bytes = Buffer.from('{"id":1,"result":"привет"}\n{"id":2,"result":null}\n{"id":3,', "utf8");

    // Разрез посреди двухбайтовой буквы.
    pair.far.write(bytes.subarray(0, 19));
    await vi.waitFor(() => expect(pair.near.bytesRead).toBe(19));
    pair.far.write(bytes.subarray(19));
    await vi.waitFor(() => expect(frames).toHaveLength(2));
    pair.far.write('"result":0}\n');
    await vi.waitFor(() => expect(frames).toHaveLength(3));

    expect(frames).toEqual([
        { id: 1, result: "привет" },
        { id: 2, result: null },
        { id: 3, result: 0 },
    ]);
});

test.each(["not json", "null", "42", '"text"'])(
    "a line that is not a frame closes the connection: %s",
    async (line) => {
        using pair = await SocketPair.open();
        const onFrame = vi.fn();
        new JsonLines(pair.near, onFrame);

        pair.far.write(`${line}\n{"id":1,"result":null}\n`);
        await once(pair.near, "close");

        expect(onFrame).not.toHaveBeenCalled();
    },
);

test("sends one line per frame and keeps silent when the socket is closed", async () => {
    using pair = await SocketPair.open();
    const lines = new JsonLines(pair.near, () => undefined);
    let received = "";
    pair.far.on("data", (chunk: Buffer) => (received += chunk.toString("utf8")));

    lines.send({ id: 1, result: "a\nb" });
    await vi.waitFor(() => expect(received).toBe('{"id":1,"result":"a\\nb"}\n'));
    pair.near.on("error", (error) => expect.unreachable(String(error)));
    pair.near.end();
    lines.send({ id: 2, result: null });
    await once(pair.far, "end");

    expect(received).toBe('{"id":1,"result":"a\\nb"}\n');
});
