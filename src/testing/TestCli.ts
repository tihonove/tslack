import { CliDIToken } from "../cli/Cli.ts";
import { createCliContainer } from "../cli/CliModule.ts";
import { ClockDIToken, type IClock, SystemClock } from "../common/Clock.ts";
import type { Home } from "../common/Home.ts";
import { TerminalDIToken } from "../common/Terminal.ts";
import { WindowHostDIToken } from "../ui/WindowHost.ts";

import { TestTerminal } from "./TestTerminal.ts";
import { TestWindowHost } from "./TestWindowHost.ts";

export interface TestCliOptions {
    readonly tty?: boolean;
    readonly clock?: IClock;
}

/** Команда `tslack` в процессе теста: терминал и окно – в памяти. */
export class TestCli {
    public readonly terminal: TestTerminal;
    public readonly window = new TestWindowHost();
    private readonly home: Home;
    private readonly clock: IClock;

    public constructor(home: Home, options: TestCliOptions = {}) {
        this.home = home;
        this.terminal = new TestTerminal({ tty: options.tty ?? true });
        this.clock = options.clock ?? new SystemClock();
    }

    public run(...args: string[]): Promise<number> {
        return createCliContainer(this.home)
            .bind(TerminalDIToken, () => this.terminal)
            .bind(WindowHostDIToken, () => this.window)
            .bind(ClockDIToken, () => this.clock)
            .get(CliDIToken)
            .run(args);
    }
}
