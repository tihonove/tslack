import { expect, test } from "vitest";

import { plainText, textMessage } from "./PlainText.ts";

test("text of every kind of block", () => {
    const { blocks } = textMessage("1", { id: "U1", name: "ada" }, "hi");

    expect(
        plainText({
            blocks: [
                ...blocks,
                {
                    kind: "bar",
                    color: null,
                    blocks: [{ kind: "text", prefix: "• ", spans: [{ text: "a" }, { text: "b" }] }],
                },
                { kind: "code", text: "x = 1" },
                { kind: "divider" },
                { kind: "image", image: { url: "u", width: null, height: null } },
            ],
        }),
    ).toBe("hi\n• ab\nx = 1\n[divider]\n[image]");
});
