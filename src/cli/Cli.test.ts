import { spawnSync } from "node:child_process";
import { createServer } from "node:net";

import { afterEach, beforeEach, expect, test, vi } from "vitest";

import { DaemonConnector } from "../client/DaemonConnector.ts";
import { SystemClock } from "../common/Clock.ts";
import { JsonLines } from "../protocol/JsonLines.ts";
import type { Frame } from "../protocol/Protocol.ts";
import { TestCli } from "../testing/TestCli.ts";
import { SkippingClock } from "../testing/TestClock.ts";
import { TestDaemon } from "../testing/TestDaemon.ts";
import { TestHome } from "../testing/TestHome.ts";

import { CliDIToken } from "./Cli.ts";
import { createCliContainer } from "./CliModule.ts";

const USAGE = `tslack – терминальный клиент Slack

  tslack open <адрес>     окно канала: ссылка Slack или id канала
  tslack thread <ссылка>  окно треда: ссылка на сообщение
  tslack login [способ]   войти в Slack; без способа – меню выбора
  tslack logout           забыть сессию
  tslack status           состояние демона и входа
  tslack daemon           демон в этом терминале, лог на экране; работающий демон заменяется
  tslack daemon stop      остановить демон
`;

let daemon: TestDaemon;
let cli: TestCli;

beforeEach(async () => {
    daemon = await TestDaemon.start();
    cli = new TestCli(daemon.home);
});

afterEach(async () => {
    vi.unstubAllEnvs();
    vi.restoreAllMocks();
    await daemon[Symbol.asyncDispose]();
});

test.each([[], ["help"], ["--help"]])("prints the usage: %s", async (...args: string[]) => {
    expect(await cli.run(...args)).toBe(0);

    expect(cli.terminal.output).toBe(USAGE);
    expect(cli.terminal.errors).toBe("");
});

test.each([["open"], ["thread"], ["dance"]])("a wrong command prints the usage as an error: %s", async (...args) => {
    expect(await cli.run(...args)).toBe(2);

    expect(cli.terminal.output).toBe("");
    expect(cli.terminal.errors).toBe(USAGE);
});

test("status and logout tell who is signed in", async () => {
    await cli.run("status");
    await daemon.signIn();
    await cli.run("status");
    daemon.slack.rejectsToken = true;
    await (await daemon.connect()).call("conversation.open", { target: "C01", thread: false }).catch(() => undefined);
    await cli.run("status");

    expect(await cli.run("logout")).toBe(0);

    expect(cli.terminal.output).toBe(
        "Slack: входа нет, выполни tslack login\n" +
            "Slack: вход выполнен – ada в Test Team\n" +
            "Slack: сессия истекла, выполни tslack login – ada в Test Team\n" +
            "Slack: входа нет, выполни tslack login\n",
    );
});

test("a command closes its connection to the daemon", async () => {
    await cli.run("status");

    await vi.waitFor(() => expect(daemon.log).toContain("#1 disconnected"));
});

test.each([
    { command: "open", thread: false },
    { command: "thread", thread: true },
])("$command shows the window until it is closed", async ({ command, thread }) => {
    await daemon.signIn();
    daemon.slack.add("U1", "hello", null);

    const exitCode = cli.run(command, "https://fake.slack.com/archives/C01/p1700000000000100");
    await vi.waitFor(() =>
        expect(cli.window.backend.screenToString().split("\n")[0]?.trimEnd()).toBe(
            thread ? " #general › тред" : " #general",
        ),
    );
    cli.window.backend.sendKey("q");

    expect(await exitCode).toBe(0);
});

test("without a login there is no window", async () => {
    expect(await cli.run("open", "C01")).toBe(1);

    expect(cli.terminal.output).toBe("Slack: входа нет, выполни tslack login\n");
    expect(cli.window.app).toBeNull();
});

test("a daemon error becomes one line and exit code 1", async () => {
    expect(await cli.run("login", "password")).toBe(1);

    expect(cli.terminal.errors).toBe("tslack: Нет способа входа password\n");
});

test("an unexpected error is not hidden", async () => {
    vi.spyOn(DaemonConnector.prototype, "connect").mockRejectedValue(new TypeError("bug"));

    await expect(cli.run("status")).rejects.toThrow("bug");
});

test("the window needs a terminal", async () => {
    await daemon.signIn();
    const errors: string[] = [];
    vi.spyOn(process.stderr, "write").mockImplementation((text) => errors.push(String(text)) > 0);
    const isTTY = process.stdin.isTTY;
    process.stdin.isTTY = false;

    // Контейнер как в настоящей программе, с потоками процесса.
    const exitCode = await createCliContainer(daemon.home).get(CliDIToken).run(["open", "C01"]);
    process.stdin.isTTY = isTTY;

    expect(exitCode).toBe(1);
    expect(errors).toEqual(["tslack: Окну нужен терминал\n"]);
});

test("daemon stop waits until the process is gone", async () => {
    using home = new TestHome();
    const own = new TestCli(home);
    const client = await new DaemonConnector(home, new SystemClock()).connect();
    const { pid } = await client.call("hello", { protocol: 1 });

    expect(await own.run("daemon", "stop")).toBe(0);
    expect(() => process.kill(pid, 0)).toThrow("ESRCH");
    expect(await own.run("daemon", "stop")).toBe(0);

    expect(own.terminal.output).toBe("Демон остановлен\nДемон не запущен\n");
});

test("daemon stop works with a daemon of another protocol version", async () => {
    using home = new TestHome();
    const own = new TestCli(home);
    const { pid } = spawnSync(process.execPath, ["-e", ""]);
    const requests: Frame[] = [];
    let closed = false;
    const server = createServer((socket) => {
        const lines = new JsonLines(socket, (frame) => {
            requests.push(frame);
            lines.send({ id: requests.length, result: { protocol: 99, pid } });
        });
        socket.on("close", () => (closed = true));
    });
    await new Promise<void>((resolve) => server.listen(home.socketPath, resolve));

    expect(await own.run("daemon", "stop")).toBe(0);

    expect(requests).toEqual([
        { id: 1, method: "hello", params: { protocol: 1 } },
        { id: 2, method: "daemon.stop", params: {} },
    ]);
    await vi.waitFor(() => expect(closed).toBe(true));
    server.close();
});

test("daemon stop reports a process that does not exit", async () => {
    // Демон живёт в процессе теста, а тот никуда не денется.
    const clock = new SkippingClock("2023-11-15T00:00:00.000Z");
    const own = new TestCli(daemon.home, { clock });

    expect(await own.run("daemon", "stop")).toBe(1);

    expect(own.terminal.errors).toBe(`tslack: Демон (pid ${process.pid}) не остановился\n`);
    expect(clock.now()).toBe(Date.parse("2023-11-15T00:00:05.020Z"));
});

test("daemon replaces the running one and works in this terminal", async () => {
    using home = new TestHome();
    const own = new TestCli(home);
    vi.stubEnv("TSLACK_SLACK_TOKEN", "xoxp-1");
    let log = "";
    vi.spyOn(process.stderr, "write").mockImplementation((text) => {
        log += String(text);
        return true;
    });
    const connector = new DaemonConnector(home, new SystemClock());
    const { pid } = await (await connector.connect()).call("hello", { protocol: 1 });

    const exitCode = own.run("daemon");
    await vi.waitFor(() => expect(log).toContain("listening on"), 5000);
    const client = await connector.connect();
    const replaced = await client.call("hello", { protocol: 1 });
    const methods = await client.call("auth.methods", {});
    await client.call("daemon.stop", {});

    expect(await exitCode).toBe(0);
    expect(own.terminal.errors).toBe("Работавший демон остановлен, запускаю здесь\n");
    expect(() => process.kill(pid, 0)).toThrow("ESRCH");
    expect(replaced.pid).toBe(process.pid);
    expect(methods).toHaveLength(2);
});

test("daemon says nothing about replacing when there was none", async () => {
    using home = new TestHome();
    const own = new TestCli(home);
    let log = "";
    vi.spyOn(process.stderr, "write").mockImplementation((text) => {
        log += String(text);
        return true;
    });

    const exitCode = own.run("daemon");
    await vi.waitFor(() => expect(log).toContain("listening on"), 5000);
    process.emit("SIGINT");

    expect(await exitCode).toBe(0);
    expect(own.terminal.errors).toBe("");
});
