import { declareValuePlugin, PluginKind } from "@stryker-mutator/api/plugin";

/** Имя DI-токена видно только в тексте ошибки контейнера: ломать его незачем. */
export const strykerPlugins = [
    declareValuePlugin(PluginKind.Ignore, "di-tokens", {
        shouldIgnore: ({ node }) =>
            node.type === "CallExpression" && node.callee.type === "Identifier" && node.callee.name === "token"
                ? "имя DI-токена"
                : undefined,
    }),
];
