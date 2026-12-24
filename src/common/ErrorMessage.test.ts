import { expect, test } from "vitest";

import { errorMessage } from "./ErrorMessage.ts";

test("takes the text of an error and of anything else that was thrown", () => {
    expect(errorMessage(new TypeError("boom"))).toBe("boom");
    expect(errorMessage("just text")).toBe("just text");
    expect(errorMessage(undefined)).toBe("undefined");
});
