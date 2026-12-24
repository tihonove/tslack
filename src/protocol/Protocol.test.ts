import { expect, test } from "vitest";

import { conversationKey } from "./Protocol.ts";

test("a channel and each of its threads have different keys", () => {
    expect(conversationKey({ channel: "C1", threadTs: null })).toBe("C1");
    expect(conversationKey({ channel: "C1", threadTs: "1.2" })).toBe("C1:1.2");
});
