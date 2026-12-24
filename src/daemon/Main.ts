import { Home } from "../common/Home.ts";

import { runDaemon } from "./DaemonRunner.ts";

process.exit(await runDaemon(Home.fromEnvironment(process.env), process.env));
