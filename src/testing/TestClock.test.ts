import { expect, test } from "vitest";

import { TestClock } from "./TestClock.ts";

test("fires what is due in order of time, seeing the time it was due", () => {
    const clock = new TestClock("2023-11-15T00:00:00.000Z");
    const start = clock.now();
    const fired: [string, number][] = [];
    clock.after(20, () => fired.push(["second", clock.now() - start]));
    clock.after(10, () => fired.push(["first", clock.now() - start]));
    clock.after(31, () => fired.push(["later", clock.now() - start]));

    clock.advance(30);

    expect(fired).toEqual([
        ["first", 10],
        ["second", 20],
    ]);
    expect([clock.now() - start, clock.pending]).toEqual([30, 1]);
});
