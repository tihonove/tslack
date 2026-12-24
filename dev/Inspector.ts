/**
 * Что сейчас в окне, запущенном через `npm run inspect`:
 *
 *   npm run inspector -- tree           дерево элементов
 *   npm run inspector -- frame          экран (только окно в памяти, как и всё ниже)
 *   npm run inspector -- key Enter      нажать клавишу и показать экран
 *   npm run inspector -- text "Привет"  вставить текст и показать экран
 *   npm run inspector -- stop           закрыть окно
 */
import { parseArgs } from "node:util";

import type { NodeSnapshot } from "@tuidom/inspector/protocol";

import { InspectorClient } from "./InspectorClient.ts";

const { values, positionals } = parseArgs({
    allowPositionals: true,
    options: { port: { type: "string", default: "7007" } },
});
const [command = "frame", argument = ""] = positionals;

function describe({ type, id, box, focused, text }: NodeSnapshot): string {
    const name = id === undefined ? type : `${type}#${id}`;
    const place = `${box.x},${box.y} ${box.width}×${box.height}`;
    return `${name}  [${place}]${focused ? "  ← фокус" : ""}${text === undefined ? "" : `  ${JSON.stringify(text)}`}`;
}

using client = await InspectorClient.connect(`ws://127.0.0.1:${values.port}`);
switch (command) {
    case "tree":
        for (const node of await client.nodes()) process.stdout.write(`${describe(node)}\n`);
        break;
    case "stop":
        await client.stop();
        break;
    case "key":
    case "text":
        await client[command](argument);
    // falls through
    case "frame":
        process.stdout.write(`${(await client.screen()).join("\n")}\n`);
        break;
    default:
        process.stderr.write(`Нет команды ${command}: tree, frame, key, text, stop\n`);
        process.exitCode = 2;
}
