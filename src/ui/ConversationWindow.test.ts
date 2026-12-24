import { expectScreen, screen } from "@tuidom/testing/expectScreen";
import sharp from "sharp";
import { afterEach, beforeEach, expect, test, vi } from "vitest";

import type { DaemonClient } from "../client/DaemonClient.ts";
import { TestDaemon } from "../testing/TestDaemon.ts";
import { TestTerminal } from "../testing/TestTerminal.ts";
import { TestWindowHost } from "../testing/TestWindowHost.ts";

import { ConversationWindow } from "./ConversationWindow.ts";
import { TerminalWindowHost } from "./WindowHost.ts";

const LINK = "https://fake.slack.com/archives/C01/p1700000000000100";

let daemon: TestDaemon;
let client: DaemonClient;
let host: TestWindowHost;

beforeEach(async () => {
    daemon = await TestDaemon.start();
    daemon.slack.users.set("U1", "ada").set("U2", "grace");
    client = await daemon.signIn();
    host = new TestWindowHost();
});

afterEach(async () => {
    await daemon[Symbol.asyncDispose]();
});

function run(thread = false): Promise<void> {
    return new ConversationWindow(host, daemon.clock).run(client, LINK, thread);
}

/** Ждёт кадр с этим текстом. */
async function shows(text: string): Promise<void> {
    await vi.waitFor(() => expect(host.backend.screenToString()).toContain(text));
}

test("shows the title, the conversation, the composer and the hints", async () => {
    daemon.slack.add("U2", "Deploy is stuck", null);
    const closed = run();
    expect(host.backend.screenToString().split("\n")[0]?.trim()).toBe("");
    await shows("Deploy is stuck");

    expectScreen(
        host.backend,
        screen`
             #general
            ── 14 ноября ───────────────────────────────────────────────

             G   grace  22:13
                 Deploy is stuck





            Ответить…
             Tab – лента/ответ · Enter – отправить · y – скопировать ссы
        `,
    );
    expect(host.app?.focusManager?.activeElement?.constructor.name).toBe("MessageFeedElement");
    host.backend.sendKey("q");
    await closed;
});

test("Tab goes to the composer, Escape back to the feed; q there is a letter", async () => {
    daemon.slack.add("U2", "root", null);
    const closed = run(true);
    await shows("#general › тред");

    host.backend.sendKey("Tab");
    host.backend.sendKey("q");
    host.backend.sendKey("Enter");
    await vi.waitFor(() => expect(daemon.slack.messages).toHaveLength(2));
    expect(daemon.slack.messages[1]).toMatchObject({ text: "q", thread_ts: "1700000000.000100" });

    host.backend.sendKey("Escape");
    host.backend.sendKey("q");
    await closed;
});

test("Tab also leads back to the feed, and a sent reply leaves the composer empty", async () => {
    const closed = run();
    await shows("Сообщений нет");

    host.backend.sendKey("Tab");
    host.backend.sendKey("h");
    host.backend.sendKey("i");
    host.backend.sendKey("Enter");
    await shows("Ответить…");
    await shows("ada");
    expect(host.backend.screenToString().match(/hi/g)).toHaveLength(1);

    host.backend.sendKey("Tab");
    host.backend.sendKey("q");
    await closed;
});

test("other keys neither close the window nor reload it", async () => {
    let isClosed = false;
    const closed = run().then(() => (isClosed = true));
    await shows("Сообщений нет");

    for (const key of ["x", "c", "Ctrl+A"]) host.backend.sendKey(key);
    await client.call("auth.status", {});
    expect(isClosed).toBe(false);
    host.backend.sendKey("r");
    await client.call("auth.status", {});
    expect(isClosed).toBe(false);
    expect(daemon.log.match(/conversation\.open ok/g)).toHaveLength(2);

    host.backend.sendKey("q");
    await closed;
});

test("r reads the conversation again", async () => {
    const closed = run();
    await shows("Сообщений нет");
    daemon.slack.add("U2", "from the web client", null);

    host.backend.sendKey("r");

    await shows("from the web client");
    host.backend.sendKey("q");
    await closed;
});

test("y copies the links of the message under the cursor and says so until the next key", async () => {
    daemon.slack.add("U2", "no links", null);
    daemon.slack.add("U2", "<https://example.com/1|one> <https://example.com/2|two>", null);
    const closed = run();
    await shows("one two");

    host.backend.sendKey("y");
    await shows("Скопировано: https://example.com/1 https://example.com/2");
    host.backend.sendKey("ArrowUp");
    await shows("Tab – лента/ответ");
    host.backend.sendKey("y");
    await shows("В сообщении нет ссылок");

    expect(host.copied).toEqual(["https://example.com/1\nhttps://example.com/2"]);
    host.backend.sendKey("q");
    await closed;
});

test("Ctrl+C closes the window even from the composer and unsubscribes it", async () => {
    const teardown = vi.spyOn(host.backend, "teardown");
    const closed = run();
    await shows("Сообщений нет");
    host.backend.sendKey("Tab");
    host.backend.sendKey("c");
    expect(teardown).not.toHaveBeenCalled();

    host.backend.sendKey("Ctrl+C");
    await closed;

    expect(teardown).toHaveBeenCalled();
    await vi.waitFor(() => expect(daemon.log).toContain("conversation.close ok"));
});

test("a reply sent from another window appears by itself", async () => {
    const closed = run();
    await shows("Сообщений нет");
    const other = await daemon.connect();

    await other.call("conversation.send", { ref: { channel: "C01", threadTs: null }, text: "from another window" });

    await shows("from another window");
    host.backend.sendKey("q");
    await closed;
});

test("when the daemon stops the window stays and says so on the next action", async () => {
    daemon.slack.add("U2", "still here", null);
    const closed = run();
    await shows("still here");

    await daemon.stop();
    await vi.waitFor(() => expect(client.call("auth.status", {})).rejects.toMatchObject({ code: "disconnected" }));
    host.backend.sendKey("r");

    await shows("Соединение с демоном закрыто");
    await shows("still here");
    host.backend.sendKey("q");
    await closed;
});

test("an expired session is shown in the window", async () => {
    const closed = run();
    await shows("Сообщений нет");
    daemon.slack.rejectsToken = true;

    host.backend.sendKey("r");

    await shows("Сессия Slack недействительна");
    host.backend.sendKey("q");
    await closed;
});

test("in a real terminal the window takes the whole screen and gives it back", async () => {
    const terminal = new TestTerminal({ tty: true });
    const closed = new ConversationWindow(new TerminalWindowHost(terminal, { isKitty: () => false }), daemon.clock).run(
        client,
        LINK,
        false,
    );
    await vi.waitFor(() => expect(terminal.output).toContain("general"));

    terminal.type("q");
    await closed;

    expect(terminal.output).toContain("\x1b[?1049h");
    expect(terminal.output).toContain("\x1b[?1049l");
});

test("in kitty links and pictures go to the terminal, r sends pictures again, closing removes them", async () => {
    const picture = sharp({ create: { width: 40, height: 40, channels: 3, background: "#ff0000" } });
    daemon.slack.images.set("https://files.slack.com/1", await picture.png().toBuffer());
    daemon.slack.messages.push({
        ts: "1700000000.0",
        user: "U1",
        text: "<https://example.com/1|x>",
        files: [{ name: "a", thumb_360: "https://files.slack.com/1", thumb_360_w: 40, thumb_360_h: 40 }],
    });
    const terminal = new TestTerminal({ tty: true });
    const probe = { isKitty: () => true };
    const closed = new ConversationWindow(new TerminalWindowHost(terminal, probe), daemon.clock).run(
        client,
        LINK,
        false,
    );
    const sent = (): string[] =>
        [...terminal.output.matchAll(/_Ga=T,U=1,f=100,q=2,i=(\d+),c=4,r=2,/g)].map(([, id]) => String(id));
    await vi.waitFor(() => expect(sent()).toHaveLength(1));
    await vi.waitFor(() => expect(terminal.output).toContain("\u{10EEEE}\u0305\u0305"));
    expect(terminal.output).toContain(";https://example.com/1\x1b\\x\x1b]8;;\x1b\\");

    terminal.type("y");
    await vi.waitFor(() => expect(terminal.output).toContain(`]52;c;${btoa("https://example.com/1")}\x07`));
    terminal.type("r");
    await vi.waitFor(() => expect(sent()).toHaveLength(2));
    // Окно спрятали, картинка пришла, окно показали: tmux её не передал.
    terminal.type("\x1b[O");
    terminal.type("r");
    await vi.waitFor(() => expect(sent()).toHaveLength(3));
    terminal.type("\x1b[I");
    await vi.waitFor(() => expect(sent()).toHaveLength(4));
    terminal.type("q");
    await closed;

    const removed = [...terminal.output.matchAll(/_Ga=d,d=I,q=2,i=(\d+)/g)].map(([, id]) => String(id));
    expect(removed).toEqual(sent());
    expect(new Set(removed).size).toBe(4);
});

test.each(["stdin", "stdout"] as const)("refuses to run without a terminal on %s", async (stream) => {
    const terminal = new TestTerminal({ tty: true });
    terminal[stream].isTTY = false;

    await expect(
        new ConversationWindow(new TerminalWindowHost(terminal, { isKitty: () => false }), daemon.clock).run(
            client,
            LINK,
            false,
        ),
    ).rejects.toMatchObject({ code: "no_terminal", message: "Окну нужен терминал" });
    expect(terminal.output).toBe("");
});

test.todo("the window reconnects to a restarted daemon by itself");
