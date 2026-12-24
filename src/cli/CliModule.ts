import { DaemonConnector, DaemonConnectorDIToken } from "../client/DaemonConnector.ts";
import { ClockDIToken, SystemClock } from "../common/Clock.ts";
import { type Home, HomeDIToken } from "../common/Home.ts";
import { TerminalDIToken } from "../common/Terminal.ts";
import { Container, type ContainerModule } from "../di/Container.ts";
import { ConversationWindow, ConversationWindowDIToken } from "../ui/ConversationWindow.ts";
import { GraphicsProbe, GraphicsProbeDIToken } from "../ui/GraphicsProbe.ts";
import { TerminalWindowHost, WindowHostDIToken } from "../ui/WindowHost.ts";

import { Cli, CliDIToken } from "./Cli.ts";
import { InlineSelect, InlineSelectDIToken } from "./InlineSelect.ts";
import { LoginCommand, LoginCommandDIToken } from "./LoginCommand.ts";

export const cliModule: ContainerModule<Home> = (container, home) => {
    container
        .bind(HomeDIToken, () => home)
        .bind(ClockDIToken, SystemClock)
        .bind(TerminalDIToken, () => process)
        .bind(GraphicsProbeDIToken, () => new GraphicsProbe(process.env))
        .bind(WindowHostDIToken, TerminalWindowHost)
        .bind(ConversationWindowDIToken, ConversationWindow)
        .bind(DaemonConnectorDIToken, DaemonConnector)
        .bind(InlineSelectDIToken, InlineSelect)
        .bind(LoginCommandDIToken, LoginCommand)
        .bind(CliDIToken, Cli);
};

/** Терминал, часы и место для окна тест или инспектор перепривязывает после создания. */
export function createCliContainer(home: Home): Container {
    return new Container().use(cliModule, home);
}
