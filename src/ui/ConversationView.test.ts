import { Size } from "@tuidom/core/common/geometryPromitives";
import { StyleFlags } from "@tuidom/core/common/styleFlags";
import { TuiApplication } from "@tuidom/core/dom/tuiApplication";
import { BodyElement } from "@tuidom/elements/body/bodyElement";
import { HeadlessCaptureBackend } from "@tuidom/headless-backend/headlessCaptureBackend";
import { expectScreen, screen } from "@tuidom/testing/expectScreen";
import { TestApp } from "@tuidom/testing/TestApp";
import { afterEach, beforeEach, expect, test, vi } from "vitest";

import { TestDaemon } from "../testing/TestDaemon.ts";

import { ConversationModel } from "./ConversationModel.ts";
import { ConversationView } from "./ConversationView.ts";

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
    const client = await daemon.connect();
    await client.call("auth.login", { method: "browser", wait: false, team: null });
    const model = new ConversationModel(client, "C01", false);
    const view = new ConversationView(model, { composer: true }, daemon.clock);
    const app = TestApp.createWithContent(view, new Size(40, 10));

    await model.load();
    app.render();
    expectScreen(
        app.backend,
        screen`
            grace  14.11 22:13
            Deploy is stuck, @ada can you look at th
            e logs?






            Ответить…
        `,
    );

    view.input.focus();
    for (const key of "On it") app.sendKey(key);
    app.sendKey("Enter");
    await vi.waitFor(() => expect(model.messages).toHaveLength(2));
    app.render();
    expectScreen(
        app.backend,
        screen`
            grace  14.11 22:13
            Deploy is stuck, @ada can you look at th
            e logs?

            ada  14.11 22:13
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
    const model = new ConversationModel(await daemon.signIn(), "C01", false);
    const view = new ConversationView(model, { composer }, daemon.clock);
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

test("today's messages have only the time, threads their reply count", async () => {
    daemon.clock.advance(-11 * 60 * 60 * 1000);
    daemon.slack.messages.push({ ts: "1700000000.000100", user: "U1", text: "root", reply_count: 3 });
    const { app, model } = await open(new Size(30, 4));

    await model.load();
    app.render();

    expectScreen(app.backend, "ada  22:13  ↳ 3\nroot");
});

test("the author stands out, the rest of the header is dim", async () => {
    daemon.slack.add("U1", "root", null);
    const { model, view } = await open(new Size(1, 1));
    await model.load();
    const backend = new HeadlessCaptureBackend(new Size(30, 4));
    const body = new BodyElement();
    body.setContent(view);
    const app = new TuiApplication(backend);
    app.root = body;
    app.run();

    const { cells } = backend.captureFrame();
    const styles = [0, 2, 3, 15, 16].map((column) => cells[column]?.style);

    expect(styles).toEqual([StyleFlags.Bold, StyleFlags.Bold, StyleFlags.Dim, StyleFlags.Dim, StyleFlags.None]);
});

test("scrolls to a new message and otherwise keeps the cursor", async () => {
    for (let index = 1; index <= 5; index++) daemon.slack.add("U1", `message ${index}`, null);
    const { app, model, view } = await open(new Size(30, 4));
    await model.load();
    view.list.focus();
    app.render();
    expect(app.backend.screenToString()).toContain("message 5");

    app.sendKey("ArrowUp");
    app.sendKey("ArrowUp");
    await model.load();
    expect(view.list.getCursorElement()?.id).toBe("message-1700000002.000100");

    await model.send("message 6");
    await vi.waitFor(() => expect(model.messages).toHaveLength(6));
    app.render();
    expect(view.list.getCursorElement()?.id).toBe("message-1700000005.000100");
    expect(app.backend.screenToString()).toContain("message 6");
});

test("letters do not move the cursor: they are commands of the window", async () => {
    daemon.slack.users.set("U1", "ada").set("U2", "grace");
    daemon.slack.add("U1", "one", null);
    daemon.slack.add("U2", "two", null);
    const { app, model, view } = await open(new Size(30, 8));
    await model.load();
    view.list.focus();

    app.sendKey("a");

    expect(view.list.getCursorElement()?.id).toBe("message-1700000001.000100");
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
    expect(app.focusedElement).toBe(view.list);
});

test("without a composer there is only the list", async () => {
    const { app, model } = await open(new Size(30, 3));
    await model.load();
    app.render();

    expect(app.backend.screenToString()).not.toContain("Ответить");
});
