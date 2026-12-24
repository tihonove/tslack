import { WebClient } from "@slack/web-api";
import { afterEach, beforeAll, describe, expect, test } from "vitest";

import { SystemClock } from "../src/common/Clock.ts";
import { Log } from "../src/daemon/Log.ts";
import { SlackWebApi } from "../src/daemon/slack/SlackApi.ts";
import { TestTerminal } from "../src/testing/TestTerminal.ts";

/**
 * Настоящий Slack, токен приложения из тестового воркспейса. Проверяет, что поддельный Slack не разошёлся
 * с настоящим. Без `TSLACK_LIVE_TOKEN` пропускается.
 */
const token = process.env["TSLACK_LIVE_TOKEN"] ?? "";
/** Единственный воркспейс, в который можно писать. */
const team = process.env["TSLACK_LIVE_TEAM"] ?? "";
const channel = process.env["TSLACK_LIVE_CHANNEL"] ?? "";

describe.skipIf(token === "")("live Slack", () => {
    const credentials = { token, cookie: null, userAgent: null };
    const terminal = new TestTerminal({ tty: false });
    const clock = new SystemClock();
    const api = new SlackWebApi(
        { slackApiUrl: "https://slack.com/api/", emulatorToken: null, slackWebUrl: "" },
        new Log(terminal, clock),
        clock,
    );
    const web = new WebClient(token);
    const posted: string[] = [];

    beforeAll(async () => {
        const { team_id } = await web.auth.test();
        if (team === "" || team_id !== team) throw new Error("Токен не от тестового воркспейса, писать туда нельзя");
    });

    afterEach(async () => {
        for (const ts of posted.splice(0).reverse()) await web.chat.delete({ channel, ts });
    });

    async function post(threadTs: string | null, text: string): Promise<string> {
        const { ts = "" } = await api.post(credentials, channel, threadTs, text);
        posted.push(ts);
        return ts;
    }

    test("a message and a reply come back from the channel and the thread", async () => {
        const root = await post(null, "tslack live test: root");
        const reply = await post(root, "tslack live test: reply");

        const history = await api.history(credentials, channel);
        const replies = await api.replies(credentials, channel, root);

        expect(history.at(-1)).toMatchObject({ ts: root, text: "tslack live test: root", reply_count: 1 });
        expect(replies.map(({ ts }) => ts)).toEqual([root, reply]);
    });

    test("the channel has a name", async () => {
        expect(await api.channelName(credentials, channel)).toMatch(/^#[^C]/);
    });

    test("a wrong token is an expired session", async () => {
        await expect(api.authTest({ ...credentials, token: "xoxb-wrong" })).rejects.toMatchObject({
            code: "auth_expired",
        });
    });

    test("the token does not get into the log", () => {
        expect(terminal.errors).not.toMatch(/xox/);
    });
});
