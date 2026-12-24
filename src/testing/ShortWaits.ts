import { vi } from "vitest";

/**
 * Паузы от секунды и дольше внутри чужих библиотек проходят сразу; какие просили – в `waits`.
 * С `hold` они ждут `release`. Таймеры HTTP-клиента Node идут как обычно: они короче секунды или запущены с аргументами.
 */
export class ShortWaits implements Disposable {
    public readonly waits: number[] = [];
    private readonly held: (() => void)[] = [];
    private readonly restore: () => void;

    public constructor(options: { readonly hold: boolean } = { hold: false }) {
        const real = globalThis.setTimeout;
        const spy = vi.spyOn(globalThis, "setTimeout").mockImplementation(((
            action: () => void,
            ms = 0,
            ...args: unknown[]
        ) => {
            if (ms < 1000 || args.length > 0) return real(action, ms, ...args);
            this.waits.push(ms);
            if (options.hold) {
                this.held.push(action);
                return undefined;
            }
            return real(action, 0);
        }) as typeof setTimeout);
        this.restore = () => spy.mockRestore();
    }

    /** Заканчивает задержанные паузы. */
    public release(): void {
        for (const action of this.held.splice(0)) action();
    }

    public [Symbol.dispose](): void {
        this.restore();
    }
}
