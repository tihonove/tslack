import { Size } from "@tuidom/core/common/geometryPromitives";
import { expectScreen, screen } from "@tuidom/testing/expectScreen";
import { TestApp } from "@tuidom/testing/TestApp";
import { afterEach, beforeEach, expect, test, vi } from "vitest";

import { TestDaemon } from "../testing/TestDaemon.ts";
import { ConversationModel } from "./ConversationModel.ts";
import { ConversationView } from "./ConversationView.ts";

let daemon: TestDaemon;

beforeEach(async () => {
    process.env["TZ"] = "UTC";
    daemon = await TestDaemon.start();
    daemon.browser = { teams: [{ id: "T1", name: "Test Team", token: "xoxc-1" }], cookie: "xoxd-1", userAgent: "Test" };
    daemon.slack.users.set("U1", "ada").set("U2", "grace");
});

afterEach(async () => {
    await daemon.stop();
});

test("shows a channel and appends the reply typed into the composer", async () => {
    daemon.slack.add("U2", "Deploy is stuck, <@U1> can you look at the logs?", null);
    const client = await daemon.connect();
    await client.call("auth.login", { method: "browser", wait: false, team: null });
    const model = new ConversationModel(client, "C01", false);
    const view = new ConversationView(model, { composer: true });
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
