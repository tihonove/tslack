/**
 * `tslack` с инспектором `tuidom` в окне:
 *
 *   npm run inspect -- open <адрес>                      окно в этом терминале, инспектор отдаёт дерево
 *   npm run inspect -- --headless 100x30 open <адрес>    окно в памяти, инспектор им управляет
 *
 * Адрес – `ws://127.0.0.1:7007`, другой порт – `--port`. Клиент – `npm run inspector`.
 */
import { parseArgs } from "node:util";

import { Size } from "@tuidom/core/common/geometryPromitives";

import { CliDIToken } from "../src/cli/Cli.ts";
import { createCliContainer } from "../src/cli/CliModule.ts";
import { Home } from "../src/common/Home.ts";
import { GraphicsProbe } from "../src/ui/GraphicsProbe.ts";
import { TerminalWindowHost, WindowHostDIToken } from "../src/ui/WindowHost.ts";

import { InspectorWindowHost } from "./InspectorWindowHost.ts";

const { values, positionals } = parseArgs({
    allowPositionals: true,
    options: { headless: { type: "string" }, port: { type: "string", default: "7007" } },
});
const [cols = 80, rows = 24] = (values.headless ?? "").split("x").map((side) => Number(side) || undefined);

const container = createCliContainer(Home.fromEnvironment(process.env)).bind(
    WindowHostDIToken,
    () =>
        new InspectorWindowHost(
            Number(values.port),
            new Size(cols, rows),
            values.headless === undefined ? new TerminalWindowHost(process, new GraphicsProbe(process.env)) : null,
        ),
);
process.exit(await container.get(CliDIToken).run(positionals));
