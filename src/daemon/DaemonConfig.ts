import { token } from "../di/Container.ts";

export interface DaemonConfig {
    /** Адрес Web API. `null` – настоящий Slack. */
    readonly slackApiUrl: string | null;
    /** Токен поддельного Slack: включает способ входа `emulator`. */
    readonly emulatorToken: string | null;
    /** Страница веб-клиента Slack, из вкладки с которой берётся сессия. */
    readonly slackWebUrl: string;
}

export function daemonConfigFromEnvironment(env: NodeJS.ProcessEnv): DaemonConfig {
    return {
        slackApiUrl: env["TSLACK_SLACK_URL"] ?? null,
        emulatorToken: env["TSLACK_SLACK_TOKEN"] ?? null,
        slackWebUrl: env["TSLACK_SLACK_WEB_URL"] ?? "https://app.slack.com/client",
    };
}

export const DaemonConfigDIToken = token<DaemonConfig>("DaemonConfig");
