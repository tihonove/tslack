import { Home } from "../common/Home.ts";

import { CliDIToken } from "./Cli.ts";
import { createCliContainer } from "./CliModule.ts";

// Явный выход: после окна терминал ещё держит stdin открытым.
process.exit(await createCliContainer(Home.fromEnvironment(process.env)).get(CliDIToken).run(process.argv.slice(2)));
