import { afterEach, beforeEach, expect, test, vi } from "vitest";

import { World } from "./helpers/World.ts";

let world: World;

beforeEach(async () => {
    world = await World.create();
});

afterEach(async () => {
    await world[Symbol.asyncDispose]();
});

async function signIn(): Promise<void> {
    world.signInBrowser();
    expect(await world.run("login", "browser")).toEqual({
        exitCode: 0,
        stdout: "Вошёл как ada в Fake Workspace\n",
        stderr: "",
    });
}

test("first login: the menu, the browser pane, the session picked up from the tab", async () => {
    const terminal = world.open("login");
    await terminal.shows("❯ Сессия из terminal-browser");
    terminal.type("\r");
    await terminal.shows("Открываю Slack в terminal-browser");
    await vi.waitFor(() => expect(world.browser.calls).toContain(`open ${world.slack.webUrl} --split right`));
    world.signInBrowser();

    await terminal.shows("Вошёл как ada в Fake Workspace");
    expect(await terminal.exited).toBe(0);

    expect(await world.run("status")).toMatchObject({
        exitCode: 0,
        stdout: "Slack: вход выполнен – ada в Fake Workspace\n",
    });
    expect(world.slack.requests[0]).toMatchObject({ cookie: "xoxd-fake-ada", userAgent: "FakeBrowser/1.0" });
    expect(world.daemonLog).not.toMatch(/xox/);
});

test("a reply typed in one window appears in another; q gives the terminal back", async () => {
    await signIn();
    const root = await world.slack.post("grace", "Deploy is stuck, can you look?");
    const thread = world.open("thread", world.slack.link(root));
    const second = world.open("thread", world.slack.link(root));
    await thread.shows("Deploy is stuck");
    await second.shows("Deploy is stuck");
    expect(thread.screen[0]).toBe(" #general › тред");
    expect(thread.isFullScreen).toBe(true);

    thread.type("\t");
    thread.type("On it");
    await thread.shows("On it");
    thread.type("\r");
    await second.shows("On it");

    thread.type("\x1b");
    second.type("q");
    expect(await second.exited).toBe(0);
    expect(second.isFullScreen).toBe(false);
    thread.type("\x03");
    expect(await thread.exited).toBe(0);
    expect(world.daemonLog).not.toMatch(/xox|On it|Deploy/);
});

test("r brings messages written elsewhere", async () => {
    await signIn();
    await world.slack.post("grace", "first");
    const window = world.open("open", world.slack.general);
    await window.shows("first");

    await world.slack.post("grace", "second");
    window.type("r");

    await window.shows("second");
});

test("a revoked session: the window says so, the next one asks to sign in", async () => {
    await signIn();
    const window = world.open("open", world.slack.general);
    await window.shows("Сообщений нет");
    world.slack.revoke("xoxc-fake-ada");

    window.type("r");
    await window.shows("Сессия Slack недействительна. Выполни tslack login");

    expect(await world.run("open", world.slack.general)).toMatchObject({
        exitCode: 1,
        stdout: "Slack: сессия истекла, выполни tslack login – ada в Fake Workspace\n",
    });
});

test("tslack daemon takes over from the background one; an open window survives and says the link is gone", async () => {
    await signIn();
    const window = world.open("open", world.slack.general);
    await window.shows("Сообщений нет");

    const daemon = world.open("daemon");
    await daemon.shows("Работавший демон остановлен, запускаю здесь");
    await daemon.shows("listening on");
    window.type("r");
    await window.shows("Соединение с демоном закрыто");
    window.type("q");
    expect(await window.exited).toBe(0);

    // Новый демон прочитал сохранённую сессию.
    const next = world.open("open", world.slack.general);
    await next.shows("Сообщений нет");
    await daemon.shows("conversation.open ok");
    daemon.type("\x03");
    expect(await daemon.exited).toBe(0);
});

test("without a terminal windows and menus refuse, and other commands work", async () => {
    await signIn();

    expect(await world.run("open", world.slack.general)).toEqual({
        exitCode: 1,
        stdout: "",
        stderr: "tslack: Окну нужен терминал\n",
    });
    expect(await world.run("login")).toMatchObject({
        exitCode: 1,
        stderr: "tslack: «Способ входа»: для выбора нужен терминал\n",
    });
    expect(await world.run("daemon", "stop")).toMatchObject({ exitCode: 0, stdout: "Демон остановлен\n" });
    expect(await world.run("daemon", "stop")).toMatchObject({ exitCode: 0, stdout: "Демон не запущен\n" });
});
