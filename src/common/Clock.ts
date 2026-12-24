import { token } from "../di/Container.ts";

/** Время – внешняя граница: в тестах часы переводятся вручную. */
export interface IClock {
    /** Миллисекунды эпохи. */
    now(): number;
    sleep(ms: number): Promise<void>;
    /** Возвращает функцию отмены. */
    after(ms: number, action: () => void): () => void;
}

export class SystemClock implements IClock {
    public static dependencies = [] as const;

    public now(): number {
        return Date.now();
    }

    public sleep(ms: number): Promise<void> {
        return new Promise<void>((resolve) => {
            this.after(ms, resolve);
        });
    }

    public after(ms: number, action: () => void): () => void {
        const timer = setTimeout(action, ms);
        return () => clearTimeout(timer);
    }
}

export const ClockDIToken = token<IClock>("Clock");
