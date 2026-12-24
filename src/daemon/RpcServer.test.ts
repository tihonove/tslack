import { once } from "node:events";
import { existsSync, statSync } from "node:fs";
import { connect, type Socket } from "node:net";

import { afterEach, beforeEach, expect, test, vi } from "vitest";

import { DaemonClient } from "../client/DaemonClient.ts";
import { type AuthStatus, RpcError } from "../protocol/Protocol.ts";
import { textMessage } from "../testing/PlainText.ts";
import { TempDir } from "../testing/TempDir.ts";
import { TestClock } from "../testing/TestClock.ts";
import { TestTerminal } from "../testing/TestTerminal.ts";

import { Log } from "./Log.ts";
import { RpcServer } from "./RpcServer.ts";

const STATUS: AuthStatus = { state: "signedOut", team: null, user: null };
const SIGNED_IN = { state: "signedIn", user: "ada" } as const;

let dir: TempDir;
let path: string;
let clock: TestClock;
let terminal: TestTerminal;
let server: RpcServer;

beforeEach(async () => {
    dir = new TempDir();
    path = `${dir.path}/s`;
    clock = new TestClock("2023-11-15T00:00:00.000Z");
    terminal = new TestTerminal({ tty: false });
    server = new RpcServer(new Log(terminal, clock), clock);
    await server.listen(path);
});

afterEach(async () => {
    await server.close();
    dir[Symbol.dispose]();
});

function log(): string[] {
    return terminal.errors.replaceAll("2023-11-15T00:00:00.000Z ", "").trimEnd().split("\n");
}

async function open(): Promise<Socket> {
    const socket = connect(path);
    await once(socket, "connect");
    return socket;
}

test("only the owner may connect", () => {
    expect(statSync(path).mode & 0o777).toBe(0o600);
});

test("answers a call and logs its name and duration, not its parameters", async () => {
    server.handle("conversation.send", async ({ text }) => {
        await clock.sleep(15);
        return textMessage("1", { id: "U1", name: "ada" }, text);
    });
    const client = new DaemonClient(await open());

    const sent = client.call("conversation.send", { ref: { channel: "C1", threadTs: null }, text: "secret" });
    await vi.waitFor(() => expect(clock.pending).toBe(1));
    clock.advance(15);

    expect(await sent).toEqual(textMessage("1", { id: "U1", name: "ada" }, "secret"));
    expect(terminal.errors).toBe(
        "2023-11-15T00:00:00.000Z #1 connected\n2023-11-15T00:00:00.015Z #1 conversation.send ok 15ms\n",
    );
    client.close();
});

test("passes errors to the client with their code", async () => {
    server.handle("auth.status", () => {
        clock.advance(40);
        throw new RpcError("slack_error", "нет доступа");
    });
    server.handle("auth.methods", () => {
        throw new Error("broken");
    });
    server.handle("auth.logout", () => {
        // eslint-disable-next-line @typescript-eslint/only-throw-error -- чужой код может бросить что угодно
        throw "just text";
    });
    const client = new DaemonClient(await open());

    await expect(client.call("auth.status", {})).rejects.toMatchObject({ code: "slack_error", message: "нет доступа" });
    await expect(client.call("auth.methods", {})).rejects.toMatchObject({ code: "internal", message: "broken" });
    await expect(client.call("auth.logout", {})).rejects.toMatchObject({ code: "internal", message: "just text" });
    await expect(client.call("daemon.stop", {})).rejects.toMatchObject({
        code: "unknown_method",
        message: "Демон не знает метод daemon.stop",
    });

    expect(terminal.errors.replace(/^\S+ /gm, "")).toBe(
        "#1 connected\n" +
            "#1 auth.status failed 40ms: slack_error: нет доступа\n" +
            "#1 auth.methods failed 0ms: internal: broken\n" +
            "#1 auth.logout failed 0ms: internal: just text\n" +
            "#1 daemon.stop failed 0ms: unknown_method: Демон не знает метод daemon.stop\n",
    );
    client.close();
});

test("events reach everybody or only the subscribers of a topic", async () => {
    server.handle("auth.status", (_params, connection) => {
        connection.topics.add("C1");
        return STATUS;
    });
    const subscriber = new DaemonClient(await open());
    const other = new DaemonClient(await open());
    const received: string[] = [];
    subscriber.on("auth.changed", ({ team }) => received.push(`subscriber ${team ?? ""}`));
    other.on("auth.changed", ({ team }) => received.push(`other ${team ?? ""}`));
    await subscriber.call("auth.status", {});

    server.emit("auth.changed", { ...SIGNED_IN, team: "topic" }, "C1");
    server.emit("auth.changed", { ...SIGNED_IN, team: "nobody" }, "C2");
    server.emit("auth.changed", { ...SIGNED_IN, team: "all" }, null);
    await vi.waitFor(() => expect(received).toHaveLength(3));

    expect(received.sort()).toEqual(["other all", "subscriber all", "subscriber topic"]);
    expect(log().filter((line) => line.startsWith("event"))).toEqual([
        "event auth.changed → #1",
        "event auth.changed → nobody",
        "event auth.changed → #1 #2",
    ]);
    subscriber.close();
    other.close();
});

test("garbage in the socket drops this connection and nothing else", async () => {
    server.handle("auth.status", () => STATUS);
    const vandal = await open();
    vandal.write("null\n");
    await once(vandal, "close");

    const client = new DaemonClient(await open());

    expect(await client.call("auth.status", {})).toEqual(STATUS);
    expect(log()).toContain("#1 disconnected");
    server.emit("auth.changed", STATUS, null);
    expect(log().at(-1)).toBe("event auth.changed → #2");
    client.close();
});

test("frames that are not requests are ignored", async () => {
    server.handle("auth.status", () => STATUS);
    const socket = await open();

    socket.write('{"id":1,"result":null}\n{"id":2,"method":"auth.status","params":{}}\n');
    const [data] = (await once(socket, "data")) as [Buffer];

    expect(data.toString("utf8")).toBe('{"id":2,"result":{"state":"signedOut","team":null,"user":null}}\n');
    socket.destroy();
});

test("a client that left in the middle of a call does not break the server", async () => {
    let finish = (): void => undefined;
    const called = new Promise<{ readonly closed: boolean }>((resolve) => {
        server.handle("auth.status", async (_params, connection) => {
            resolve(connection);
            await new Promise<void>((done) => (finish = done));
            return STATUS;
        });
    });
    server.handle("auth.methods", () => []);
    const client = new DaemonClient(await open());

    client.call("auth.status", {}).catch(() => undefined);
    const connection = await called;
    expect(connection.closed).toBe(false);
    client.close();
    await vi.waitFor(() => expect(connection.closed).toBe(true));
    finish();

    const next = new DaemonClient(await open());
    expect(await next.call("auth.methods", {})).toEqual([]);
    expect(log()).toContain("#1 auth.status ok 0ms");
    next.close();
});

test("an answer to a client that has just gone does not break the server", async () => {
    const client = new DaemonClient(await open());
    server.handle("auth.status", () => {
        // Файловый дескриптор закрыт, а сервер об этом ещё не знает: запись даст EPIPE.
        client.close();
        return STATUS;
    });

    await expect(client.call("auth.status", {})).rejects.toMatchObject({ code: "disconnected" });

    await vi.waitFor(() => expect(log()).toContain("#1 disconnected"));
});

test("close disconnects clients, removes the socket file and may be repeated", async () => {
    const client = await open();

    await server.close();
    await server.close();
    await once(client, "close");

    expect(existsSync(path)).toBe(false);
});

test("reports a path it cannot listen on", async () => {
    const other = new RpcServer(new Log(terminal, clock), clock);

    await expect(other.listen(`${dir.path}/missing/s`)).rejects.toThrow(/^listen /);
    await expect(other.listen(path)).rejects.toMatchObject({
        message: `демон уже запущен на ${path}`,
        cause: { code: "EADDRINUSE" },
    });
});
