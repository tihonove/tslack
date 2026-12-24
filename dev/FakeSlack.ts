/**
 * Поддельный Slack для разработки: эмулятор Web API с вымышленным воркспейсом и страница,
 * которая выглядит для демона как вкладка веб-клиента с выполненным входом.
 *
 *   npm run fake-slack
 *   npm run fake -- login            вход через меню
 *   npm run fake -- open <ссылка>    ссылки печатает эта команда
 */
import { createServer } from "node:http";

import { createEmulator } from "emulate";

const API_PORT = 4310;
const WEB_PORT = 4311;
const SCOPES = ["chat:write", "channels:read", "channels:history", "channels:join", "users:read", "team:read"];

const emulator = await createEmulator({
    service: "slack",
    port: API_PORT,
    seed: {
        slack: {
            team: { name: "Fake Workspace", domain: "fake" },
            users: [
                { name: "ada", real_name: "Ada Lovelace" },
                { name: "grace", real_name: "Grace Hopper" },
            ],
            channels: [{ name: "general", topic: "Everything" }],
            tokens: [
                { token: "xoxp-fake-ada", type: "user", user: "ada", scopes: SCOPES },
                { token: "xoxp-fake-grace", type: "user", user: "grace", scopes: SCOPES },
            ],
        },
    },
});

async function api(token: string, method: string, body: Record<string, unknown>): Promise<Record<string, unknown>> {
    const response = await fetch(`${emulator.url}/api/${method}`, {
        method: "POST",
        headers: { authorization: `Bearer ${token}`, "content-type": "application/json" },
        body: JSON.stringify(body),
    });
    const result = (await response.json()) as Record<string, unknown>;
    if (result["ok"] !== true) throw new Error(`${method}: ${JSON.stringify(result)}`);
    return result;
}

const channels = (await api("xoxp-fake-ada", "conversations.list", {}))["channels"] as { id: string; name: string }[];
const channel = channels.find((candidate) => candidate.name === "general")?.id ?? "";
for (const token of ["xoxp-fake-ada", "xoxp-fake-grace"]) {
    await api(token, "conversations.join", { channel });
}
await api("xoxp-fake-grace", "chat.postMessage", { channel, text: "Good morning! Who is on call today?" });
const root = (await api("xoxp-fake-ada", "chat.postMessage", {
    channel,
    text: "The nightly build is red again, looking into it. Details: <https://example.com/builds/42|build 42>",
})) as { ts?: string };
await api("xoxp-fake-grace", "chat.postMessage", { channel, thread_ts: root.ts, text: "Is it the flaky test?" });
await api("xoxp-fake-ada", "chat.postMessage", {
    channel,
    thread_ts: root.ts,
    text: "No, a real one this time &amp; I have a fix.",
});

const page = `<!doctype html><meta charset="utf-8"><title>Fake Slack</title>
<script>localStorage.setItem("localConfig_v2", JSON.stringify({
    teams: { T_FAKE: { id: "T_FAKE", name: "Fake Workspace", token: "xoxp-fake-ada" } }
}));</script>
<body style="font: 16px sans-serif; padding: 2em"><h1>Fake Slack</h1><p>Signed in as ada.</p>`;
createServer((_request, response) => {
    response.writeHead(200, { "content-type": "text/html", "set-cookie": "d=xoxd-fake; HttpOnly; Path=/" });
    response.end(page);
}).listen(WEB_PORT, "127.0.0.1");

const packedTs = (root.ts ?? "").replace(".", "");
process.stdout.write(
    [
        `Web API:   ${emulator.url}/api/`,
        `Веб-вход:  http://127.0.0.1:${WEB_PORT}/client`,
        `Канал:     https://fake.slack.com/archives/${channel}`,
        `Тред:      https://fake.slack.com/archives/${channel}/p${packedTs}`,
        "",
    ].join("\n"),
);
