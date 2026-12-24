import { ClockDIToken, SystemClock } from "../common/Clock.ts";
import { type Home, HomeDIToken } from "../common/Home.ts";
import { TerminalDIToken } from "../common/Terminal.ts";
import { Container, type ContainerModule } from "../di/Container.ts";

import { AuthService, AuthServiceDIToken } from "./auth/AuthService.ts";
import { BrowserSessionDIToken, TerminalBrowserSession } from "./auth/BrowserSession.ts";
import { SessionStore, SessionStoreDIToken } from "./auth/SessionStore.ts";
import { ConversationService, ConversationServiceDIToken } from "./conversations/ConversationService.ts";
import { EmojiService, EmojiServiceDIToken } from "./conversations/EmojiService.ts";
import { Daemon, DaemonDIToken } from "./Daemon.ts";
import { DaemonApi, DaemonApiDIToken } from "./DaemonApi.ts";
import { type DaemonConfig, DaemonConfigDIToken } from "./DaemonConfig.ts";
import { ImageService, ImageServiceDIToken } from "./images/ImageService.ts";
import { Log, LogDIToken } from "./Log.ts";
import { RpcServer, RpcServerDIToken } from "./RpcServer.ts";
import { SlackApiDIToken, SlackWebApi } from "./slack/SlackApi.ts";

export interface DaemonContext {
    readonly home: Home;
    readonly config: DaemonConfig;
}

export const daemonModule: ContainerModule<DaemonContext> = (container, context) => {
    container
        .bind(HomeDIToken, () => context.home)
        .bind(DaemonConfigDIToken, () => context.config)
        .bind(ClockDIToken, SystemClock)
        .bind(TerminalDIToken, () => process)
        .bind(LogDIToken, Log)
        .bind(RpcServerDIToken, RpcServer)
        .bind(SlackApiDIToken, SlackWebApi)
        .bind(BrowserSessionDIToken, TerminalBrowserSession)
        .bind(SessionStoreDIToken, SessionStore)
        .bind(AuthServiceDIToken, AuthService)
        .bind(ConversationServiceDIToken, ConversationService)
        .bind(EmojiServiceDIToken, EmojiService)
        .bind(ImageServiceDIToken, ImageService)
        .bind(DaemonApiDIToken, DaemonApi)
        .bind(DaemonDIToken, Daemon);
};

/** Внешние границы (`SlackApiDIToken`, `BrowserSessionDIToken`, `ClockDIToken`, `TerminalDIToken`) тест перепривязывает после создания. */
export function createDaemonContainer(context: DaemonContext): Container {
    return new Container().use(daemonModule, context);
}
