import { once } from "node:events";

import { expect, test, vi } from "vitest";

import { SocketPair } from "../testing/SocketPair.ts";

import { DaemonClient } from "./DaemonClient.ts";

test("matches answers to calls by id, in any order", async () => {
    using pair = await SocketPair.open();
    const client = new DaemonClient(pair.near);

    const status = client.call("auth.status", {});
    const methods = client.call("auth.methods", {});
    const [sent] = (await once(pair.far, "data")) as [Buffer];
    pair.far.write('{"id":2,"result":[]}\n{"id":1,"error":{"code":"internal","message":"boom"}}\n');

    expect(sent.toString("utf8")).toBe(
        '{"id":1,"method":"auth.status","params":{}}\n{"id":2,"method":"auth.methods","params":{}}\n',
    );
    expect(await methods).toEqual([]);
    await expect(status).rejects.toMatchObject({ code: "internal", message: "boom" });
});

test("ignores requests from the daemon and answers nobody waits for", async () => {
    using pair = await SocketPair.open();
    const client = new DaemonClient(pair.near);

    const status = client.call("auth.status", {});
    pair.far.write('{"id":1,"method":"hello","params":{}}\n{"id":9,"result":null}\n{"id":1,"result":"answer"}\n');

    expect(await status).toBe("answer");
});

test("delivers events to subscribers of this event until they unsubscribe", async () => {
    using pair = await SocketPair.open();
    const client = new DaemonClient(pair.near);
    const first = vi.fn();
    const second = vi.fn();
    const unsubscribe = client.on("auth.changed", first);
    client.on("auth.changed", second);

    pair.far.write('{"event":"conversation.message","params":0}\n{"event":"auth.changed","params":1}\n');
    await vi.waitFor(() => expect(second).toHaveBeenCalledTimes(1));
    unsubscribe();
    pair.far.write('{"event":"auth.changed","params":2}\n');
    await vi.waitFor(() => expect(second).toHaveBeenCalledTimes(2));

    expect(first.mock.calls).toEqual([[1]]);
    expect(second.mock.calls).toEqual([[1], [2]]);
});

test("a lost connection fails the calls in flight and all later ones", async () => {
    using pair = await SocketPair.open();
    const client = new DaemonClient(pair.near);
    const error = { code: "disconnected", message: "Соединение с демоном закрыто" };

    const inFlight = client.call("auth.status", {});
    pair.far.destroy();

    await expect(inFlight).rejects.toMatchObject(error);
    await expect(client.call("auth.status", {})).rejects.toMatchObject(error);
});

test("a socket error does not escape the client", async () => {
    using pair = await SocketPair.open();
    const client = new DaemonClient(pair.near);

    const inFlight = client.call("auth.status", {});
    pair.near.destroy(new Error("reset"));

    await expect(inFlight).rejects.toMatchObject({ code: "disconnected" });
});

test("close drops the connection", async () => {
    using pair = await SocketPair.open();
    pair.far.resume();

    new DaemonClient(pair.near).close();

    await once(pair.far, "close");
    expect(pair.near.destroyed).toBe(true);
});
