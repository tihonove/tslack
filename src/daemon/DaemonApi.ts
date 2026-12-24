import { token } from "../di/Container.ts";
import { conversationKey } from "../protocol/Protocol.ts";

import { AuthService, AuthServiceDIToken } from "./auth/AuthService.ts";
import { ConversationService, ConversationServiceDIToken } from "./conversations/ConversationService.ts";
import { RpcServer, RpcServerDIToken } from "./RpcServer.ts";

/** Связывает методы и события протокола с сервисами. Сервисы про протокол не знают. */
export class DaemonApi {
    public static dependencies = [RpcServerDIToken, AuthServiceDIToken, ConversationServiceDIToken] as const;

    private readonly rpc: RpcServer;
    private readonly auth: AuthService;
    private readonly conversations: ConversationService;

    public constructor(rpc: RpcServer, auth: AuthService, conversations: ConversationService) {
        this.rpc = rpc;
        this.auth = auth;
        this.conversations = conversations;
    }

    public register(): void {
        const { rpc, auth, conversations } = this;

        rpc.handle("auth.status", () => auth.status);
        rpc.handle("auth.methods", () => auth.methods);
        rpc.handle("auth.login", ({ method, wait, team }, connection) =>
            auth.login(method, wait, team, () => connection.closed),
        );
        rpc.handle("auth.logout", () => auth.logout());
        auth.onChanged((status) => rpc.emit("auth.changed", status, null));

        rpc.handle("conversation.open", async ({ target, thread }, connection) => {
            const snapshot = await conversations.open(target, thread);
            connection.topics.add(conversationKey(snapshot.ref));
            return snapshot;
        });
        rpc.handle("conversation.close", ({ ref }, connection) => {
            connection.topics.delete(conversationKey(ref));
            return null;
        });
        rpc.handle("conversation.send", ({ ref, text }) => conversations.send(ref, text));
        conversations.onMessage((ref, message) => {
            rpc.emit("conversation.message", { ref, message }, conversationKey(ref));
        });
    }
}

export const DaemonApiDIToken = token<DaemonApi>("DaemonApi");
