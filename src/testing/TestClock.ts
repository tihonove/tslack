import type { IClock } from "../common/Clock.ts";

interface Timer {
    readonly at: number;
    readonly action: () => void;
}

/** Часы, которые идут только по команде. */
export class TestClock implements IClock {
    private time: number;
    private readonly timers = new Set<Timer>();

    public constructor(start = "2023-11-15T09:00:00.000Z") {
        this.time = Date.parse(start);
    }

    /** Сколько таймеров ждут своего времени. */
    public get pending(): number {
        return this.timers.size;
    }

    public now(): number {
        return this.time;
    }

    public async sleep(ms: number): Promise<void> {
        await new Promise<void>((resolve) => this.after(ms, resolve));
    }

    public after(ms: number, action: () => void): () => void {
        const timer: Timer = { at: this.time + ms, action };
        this.timers.add(timer);
        return () => void this.timers.delete(timer);
    }

    /** Переводит часы и по порядку исполняет всё, чему пришло время. */
    public advance(ms: number): void {
        const end = this.time + ms;
        for (;;) {
            const [next] = [...this.timers].filter(({ at }) => at <= end).sort((left, right) => left.at - right.at);
            if (next === undefined) break;
            this.timers.delete(next);
            this.time = next.at;
            next.action();
        }
        this.time = end;
    }
}

/** Часы, на которых любое ожидание проходит сразу: для циклов «опрашивать, пока не выйдет срок». */
export class SkippingClock extends TestClock {
    public override async sleep(ms: number): Promise<void> {
        this.advance(ms);
    }
}
