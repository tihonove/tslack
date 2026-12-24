/**
 * Поддельный Slack для разработки: вымышленный воркспейс и страница, которая выглядит для демона как вкладка
 * веб-клиента с выполненным входом. Порт – `FAKE_SLACK_PORT`, по умолчанию 4310.
 *
 *   npm run fake-slack
 *   npm run fake -- login            вход через меню
 *   npm run fake -- open <ссылка>    ссылки печатает эта команда
 *
 * Сбои включаются командами в stdin, список печатается при запуске.
 */
import { createInterface } from "node:readline";

import { FakeSlackServer } from "../src/testing/FakeSlackServer.ts";

import { fillWithEveryKind } from "./FakeMessages.ts";

const HELP = `Команды:
  say <текст>    сообщение от grace в #general
  revoke         Slack перестаёт принимать сессию ada: invalid_auth
  limit <сек>    следующий запрос упрётся в лимит
  drop           следующие три запроса оборвутся: Slack недоступен
  restrict <м>   метод закрыт организацией: enterprise_is_restricted
`;

const slack = await FakeSlackServer.start(Number(process.env["FAKE_SLACK_PORT"] ?? 4310));
await slack.post("grace", "Good morning! Who is on call today?");
const root = await slack.post(
    "ada",
    "The nightly build is red again, looking into it. Details: <https://example.com/builds/42|build 42>",
);
await slack.post("grace", "Is it the flaky test?", root);
await slack.post("ada", "No, a real one this time &amp; I have a fix.", root);
await fillWithEveryKind(slack);

process.stdout.write(`Web API:   ${slack.apiUrl}
Веб-вход:  ${slack.webUrl}
Канал:     ${slack.link()}
Тред:      ${slack.link(root)}

${HELP}`);

for await (const line of createInterface({ input: process.stdin })) {
    const [command = "", ...rest] = line.trim().split(" ");
    const argument = rest.join(" ");
    switch (command) {
        case "say":
            await slack.post("grace", argument);
            break;
        case "revoke":
            slack.revoke("xoxc-fake-ada");
            slack.revoke("xoxp-fake-ada");
            break;
        case "limit":
            slack.fail({ kind: "rateLimit", retryAfter: Number(argument) });
            break;
        case "drop":
            slack.fail({ kind: "drop", delivered: false }, null, 3);
            break;
        case "restrict":
            slack.restrictedMethods.add(argument);
            break;
        default:
            process.stdout.write(HELP);
    }
}
