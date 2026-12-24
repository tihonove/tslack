import { afterEach, beforeEach, expect, test, vi } from "vitest";

import { SystemClock } from "./Clock.ts";

beforeEach(() => {
    vi.useFakeTimers({ now: 1700000000000 });
});

afterEach(() => {
    vi.useRealTimers();
});

test("now follows the system time", () => {
    const clock = new SystemClock();

    vi.advanceTimersByTime(250);

    expect(clock.now()).toBe(1700000000250);
});

test("sleep ends after the requested time and not earlier", async () => {
    let awake = false;
    const sleeping = new SystemClock().sleep(100).then(() => (awake = true));

    await vi.advanceTimersByTimeAsync(99);
    expect(awake).toBe(false);
    await vi.advanceTimersByTimeAsync(1);
    await sleeping;

    expect(awake).toBe(true);
});

test("a cancelled timer never fires", () => {
    const action = vi.fn();

    const cancel = new SystemClock().after(100, action);
    cancel();
    vi.advanceTimersByTime(1000);

    expect(action).not.toHaveBeenCalled();
});
