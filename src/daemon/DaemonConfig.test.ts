import { expect, test } from "vitest";

import { daemonConfigFromEnvironment } from "./DaemonConfig.ts";

test("points at the real Slack by default and at the given one on request", () => {
    expect(daemonConfigFromEnvironment({})).toEqual({
        slackApiUrl: "https://slack.com/api/",
        emulatorToken: null,
        slackWebUrl: "https://app.slack.com/client",
    });
    expect(
        daemonConfigFromEnvironment({
            TSLACK_SLACK_URL: "http://localhost/api/",
            TSLACK_SLACK_TOKEN: "xoxp-1",
            TSLACK_SLACK_WEB_URL: "http://localhost/client",
        }),
    ).toEqual({
        slackApiUrl: "http://localhost/api/",
        emulatorToken: "xoxp-1",
        slackWebUrl: "http://localhost/client",
    });
});
