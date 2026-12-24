import { token } from "../di/Container.ts";
import { conversationKey } from "../protocol/Protocol.ts";

import { AuthService, AuthServiceDIToken } from "./auth/AuthService.ts";
import { ConversationService, ConversationServiceDIToken } from "./conversations/ConversationService.ts";
import { EmojiService, EmojiServiceDIToken } from "./conversations/EmojiService.ts";
import { ImageService, ImageServiceDIToken } from "./images/ImageService.ts";
import { RpcServer, RpcServerDIToken } from "./RpcServer.ts";

/** Связывает методы и события протокола с сервисами. Сервисы про протокол не знают. */
export class DaemonApi {
    public static dependencies = [
        RpcServerDIToken,
        AuthServiceDIToken,
        ConversationServiceDIToken,
        EmojiServiceDIToken,
        ImageServiceDIToken,
    ] as const;

    private readonly rpc: RpcServer;
    private readonly auth: AuthService;
    private readonly conversations: ConversationService;
    private readonly emoji: EmojiService;
    private readonly images: ImageService;

    public constructor(
        rpc: RpcServer,
        auth: AuthService,
        conversations: ConversationService,
        emoji: EmojiService,
        images: ImageService,
    ) {
        this.rpc = rpc;
        this.auth = auth;
        this.conversations = conversations;
        this.emoji = emoji;
        this.images = images;
    }

    public register(): void {
        const { rpc, auth, conversations, emoji, images } = this;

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

        rpc.handle("conversation.react", async ({ ref, ts, name, on }) => {
            await conversations.react(ref, ts, name, on);
            return null;
        });
        conversations.onReactions((ref, ts, reactions) => {
            rpc.emit("conversation.reactions", { ref, ts, reactions }, conversationKey(ref));
        });

        rpc.handle("emoji.find", ({ query }) => emoji.find(query));
        rpc.handle("image.load", async ({ url, width, height, format }) => ({
            data: (await images.load(url, width, height, format)).toString("base64"),
        }));
    }
}

export const DaemonApiDIToken = token<DaemonApi>("DaemonApi");
