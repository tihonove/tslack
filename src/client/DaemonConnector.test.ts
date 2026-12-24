import { mkdirSync, readFileSync, rmSync, statSync } from "node:fs";
import { createServer } from "node:net";

import { expect, test, vi } from "vitest";

import { SystemClock } from "../common/Clock.ts";
import { JsonLines } from "../protocol/JsonLines.ts";
import { SkippingClock } from "../testing/TestClock.ts";
import { TestDaemon } from "../testing/TestDaemon.ts";
import { TestHome } from "../testing/TestHome.ts";

import { DaemonConnector } from "./DaemonConnector.ts";

test("connects to the running daemon", async () => {
    await using daemon = await TestDaemon.start();

    const client = await new DaemonConnector(daemon.home, new SystemClock()).connect();

    expect(await client.call("hello", { protocol: 2 })).toEqual({ protocol: 2, pid: process.pid });
    client.close();
});

test("starts a detached daemon in the same data directory when there is none", async () => {
    using home = new TestHome();
    // Первый запуск: каталога данных ещё нет.
    rmSync(home.dir, { recursive: true });
    const connector = new DaemonConnector(home, new SystemClock());

    const client = await connector.connect();
    const { pid } = await client.call("hello", { protocol: 2 });
    // Своя группа процессов: Ctrl+C в терминале клиента демона не заденет.
    expect(process.kill(-pid, 0)).toBe(true);
    const second = await connector.connect();
    const samePid = (await second.call("hello", { protocol: 2 })).pid;
    await client.call("daemon.stop", {});
    await vi.waitFor(() => expect(() => process.kill(pid, 0)).toThrow("ESRCH"), 5000);

    expect(pid).not.toBe(process.pid);
    expect(samePid).toBe(pid);
    expect(readFileSync(home.logPath, "utf8")).toContain(`listening on ${home.socketPath}`);
    expect(statSync(home.logPath).mode & 0o777).toBe(0o600);
    expect(await connector.tryConnect()).toBeNull();
});

test("gives up when the daemon does not come up and points at its log", async () => {
    using home = new TestHome();
    // Каталог на месте сокета: демону не на чем слушать.
    mkdirSync(home.socketPath);
    const clock = new SkippingClock("2023-11-15T00:00:00.000Z");

    await expect(new DaemonConnector(home, clock).connect()).rejects.toMatchObject({
        code: "daemon_not_started",
        message: `Демон не запустился, см. ${home.logPath}`,
    });

    expect(clock.now()).toBe(Date.parse("2023-11-15T00:00:05.000Z"));
    // Дождаться процесса, прежде чем удалить его каталог.
    await vi.waitFor(() => expect(readFileSync(home.logPath, "utf8")).toContain("демон не запустился"), 5000);
});

test("refuses a daemon that speaks another protocol", async () => {
    using home = new TestHome();
    let closed = false;
    const server = createServer((socket) => {
        const lines = new JsonLines(socket, (frame) => {
            expect(frame).toEqual({ id: 1, method: "hello", params: { protocol: 2 } });
            lines.send({ id: 1, result: { protocol: 99, pid: 1 } });
        });
        socket.on("close", () => (closed = true));
    });
    await new Promise<void>((resolve) => server.listen(home.socketPath, resolve));

    await expect(new DaemonConnector(home, new SystemClock()).connect()).rejects.toMatchObject({
        code: "protocol_mismatch",
        message: "Демон говорит на протоколе 99, клиент – на 2. Перезапусти демон: tslack daemon stop",
    });

    await vi.waitFor(() => expect(closed).toBe(true));
    server.close();
});
