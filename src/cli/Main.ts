import { DaemonConnector, DaemonConnectorDIToken } from "../client/DaemonConnector.ts";
import { Home, HomeDIToken } from "../common/Home.ts";
import { Container } from "../di/Container.ts";
import { Cli, CliDIToken } from "./Cli.ts";
import { InlineSelect, InlineSelectDIToken } from "./InlineSelect.ts";
import { LoginCommand, LoginCommandDIToken } from "./LoginCommand.ts";

const container = new Container()
    .bind(HomeDIToken, () => Home.fromEnvironment(process.env))
    .bind(DaemonConnectorDIToken, DaemonConnector)
    .bind(InlineSelectDIToken, InlineSelect)
    .bind(LoginCommandDIToken, LoginCommand)
    .bind(CliDIToken, Cli);

// Явный выход: после окна терминал ещё держит stdin открытым.
process.exit(await container.get(CliDIToken).run(process.argv.slice(2)));
