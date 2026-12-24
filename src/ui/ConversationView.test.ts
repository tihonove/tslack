import { Size } from "@tuidom/core/common/geometryPromitives";
import { expectScreen, screen } from "@tuidom/testing/expectScreen";
import { TestApp } from "@tuidom/testing/TestApp";
import sharp from "sharp";
import { afterEach, beforeEach, expect, test, vi } from "vitest";

import { TestDaemon } from "../testing/TestDaemon.ts";

import { ConversationModel } from "./ConversationModel.ts";
import { ConversationView } from "./ConversationView.ts";
import { ImageLoader } from "./ImageLoader.ts";

let daemon: TestDaemon;

beforeEach(async () => {
    daemon = await TestDaemon.start();
    daemon.slack.users.set("U1", "ada").set("U2", "grace");
});

afterEach(async () => {
    await daemon[Symbol.asyncDispose]();
});

test("shows a channel and appends the reply typed into the composer", async () => {
    daemon.slack.add("U2", "Deploy is stuck, <@U1> can you look at the logs?", null);
    const { app, model, view } = await open(new Size(40, 12), true);

    await model.load();
    app.render();
    expectScreen(
        app.backend,
        screen`
            ── 14 ноября ───────────────────────────

             G   grace  22:13
                 Deploy is stuck, @ada can you look
                 at the logs?






            Ответить…
        `,
    );

    view.input.focus();
    for (const key of "On it") app.sendKey(key);
    app.sendKey("Enter");
    await vi.waitFor(() => expect(view.input.inputState.value).toBe(""));
    app.render();
    expectScreen(
        app.backend,
        screen`
            ── 14 ноября ───────────────────────────

             G   grace  22:13
                 Deploy is stuck, @ada can you look
                 at the logs?

             A   ada  22:13
                 On it



            Ответить…
        `,
    );
});

/** Экран ленты `C01`; `load` ещё не вызван. */
async function open(
    size: Size,
    composer = false,
): Promise<{ app: TestApp; model: ConversationModel; view: ConversationView }> {
    const client = await daemon.signIn();
    const model = new ConversationModel(client, "C01", false);
    const view = new ConversationView(
        model,
        { composer, hyperlinks: false },
        new ImageLoader(client, null),
        daemon.clock,
    );
    return { app: TestApp.createWithContent(view, size), model, view };
}

test("tells loading, an empty conversation and an error apart", async () => {
    const { app, model } = await open(new Size(30, 2));
    app.render();
    expectScreen(app.backend, "\nЗагрузка…");

    await model.load();
    app.render();
    expectScreen(app.backend, "\nСообщений нет");

    daemon.slack.failure = "slack_error";
    await model.load();
    app.render();
    expectScreen(app.backend, "\nСбой Slack");
});

/** Лента без служебных строк внизу. */
function rows(app: TestApp): string[] {
    app.render();
    return app.backend
        .screenToString()
        .split("\n")
        .map((line) => line.trimEnd())
        .filter((line) => line !== "");
}

test("messages of one author go together until another author, a pause, a day or an event", async () => {
    const add = (ts: string, user: string, text: string, subtype?: string): void => {
        daemon.slack.messages.push({ ts, user, text, ...(subtype === undefined ? {} : { subtype }) });
    };
    add("1700000000.0", "U1", "one");
    add("1700000299.0", "U1", "two");
    add("1700000599.0", "U1", "after five minutes");
    add("1700000600.0", "U2", "another author");
    add("1700000601.0", "U2", "joined", "channel_join");
    add("1700000602.0", "U1", "joined too", "channel_join");
    add("1700000603.0", "U1", "after an event");
    add("1700006399.0", "U1", "before midnight");
    add("1700006400.0", "U1", "next day");
    const { app, model } = await open(new Size(30, 60));

    await model.load();

    expect(rows(app)).toEqual([
        "── 14 ноября ─────────────────",
        " A   ada  22:13",
        "     one",
        "     two",
        " A   ada  22:23",
        "     after five minutes",
        " G   grace  22:23",
        "     another author",
        "     joined  22:23",
        "     joined too  22:23",
        " A   ada  22:23",
        "     after an event",
        " A   ada  23:59",
        "     before midnight",
        "── Сегодня ───────────────────",
        " A   ada  00:00",
        "     next day",
    ]);
});

test("events of the channel follow each other without gaps, whoever they are about", async () => {
    daemon.slack.messages.push(
        { ts: "1700000000.0", user: "U1", text: "joined", subtype: "channel_join" },
        { ts: "1700000001.0", user: "U2", text: "joined too", subtype: "channel_join" },
    );
    const { app, model } = await open(new Size(30, 6));

    await model.load();
    app.render();

    expect(app.backend.screenToString()).toMatch(/joined {2}22:13 *\n {5}joined too/);
});

test("a message of another year is dated with it", async () => {
    daemon.slack.messages.push({ ts: "1600000000.0", user: "U1", text: "old" });
    const { app, model } = await open(new Size(30, 8));

    await model.load();

    expect(rows(app)[0]).toBe("── 13 сентября 2020 ──────────");
});

test("a sent message returns the reader from the history to the end", async () => {
    for (let index = 1; index <= 5; index++) daemon.slack.add("U1", `message ${index}`, null);
    const { app, model, view } = await open(new Size(30, 5), true);
    await model.load();
    app.render();
    view.feed.focus();
    app.sendKey("Home");
    await model.load();
    expect(rows(app).join()).not.toContain("message 5");
    expect(view.feed.cursorId).toBe("1700000000.000100");

    view.input.focus();
    app.sendKey("6");
    app.sendKey("Enter");
    await vi.waitFor(() => expect(view.input.inputState.value).toBe(""));

    expect(rows(app).at(-2)).toBe("     6");
    expect(view.feed.cursorId).toBe("1700000005.000100");
});

test("a picture appears by itself when it has loaded", async () => {
    const picture = sharp({ create: { width: 40, height: 40, channels: 3, background: "#ff0000" } });
    daemon.slack.images.set("https://files.slack.com/1", await picture.png().toBuffer());
    daemon.slack.messages.push({
        ts: "1700000000.0",
        user: "U1",
        files: [{ name: "a", thumb_360: "https://files.slack.com/1", thumb_360_w: 40, thumb_360_h: 40 }],
    });
    const { app, model } = await open(new Size(30, 8));
    await model.load();
    expect(rows(app).slice(-2)).toEqual(["     ·┈┈·", "     ·┈┈·"]);

    await vi.waitFor(() => expect(rows(app).slice(-2)).toEqual(["     ▀▀▀▀", "     ▀▀▀▀"]));
});

test("knows the links of the message under the cursor", async () => {
    daemon.slack.add("U1", "<https://example.com/1|one> <https://example.com/2>", null);
    const { model, view } = await open(new Size(30, 8));
    expect(view.currentLinks).toEqual([]);

    await model.load();

    expect(view.currentLinks).toEqual(["https://example.com/1", "https://example.com/2"]);
});

test("does not send blanks, keeps the text when sending fails and clears it when it works", async () => {
    const { app, model, view } = await open(new Size(30, 4), true);
    await model.load();
    view.input.focus();
    const send = vi.spyOn(model, "send");

    app.sendKey("Space");
    app.sendKey("Enter");
    expect(send).not.toHaveBeenCalled();
    app.sendKey("a");
    daemon.slack.failure = "slack_error";
    app.sendKey("Enter");
    await vi.waitFor(() => expect(model.error).toBe("Сбой Slack"));
    expect(view.input.inputState.value).toBe(" a");

    daemon.slack.failure = null;
    app.sendKey("Enter");
    await vi.waitFor(() => expect(view.input.inputState.value).toBe(""));
    expect(daemon.slack.messages.map(({ text }) => text)).toEqual(["a"]);

    app.sendKey("Escape");
    expect(app.focusedElement).toBe(view.feed);
});

test("without a composer there is only the feed", async () => {
    const { app, model } = await open(new Size(30, 3));
    await model.load();
    app.render();

    expect(app.backend.screenToString()).not.toContain("Ответить");
});

test("a view that is not on the screen has nowhere to open the choice of a reaction", async () => {
    daemon.slack.add("U2", "hi", null);
    const client = await daemon.signIn();
    const model = new ConversationModel(client, "C01", false);
    const images = new ImageLoader(client, null);
    const view = new ConversationView(model, { composer: false, hyperlinks: false }, images, daemon.clock);
    await model.load();

    expect(() => view.pickReaction()).not.toThrow();
});
