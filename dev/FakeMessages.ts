import sharp from "sharp";

import type { FakeSlackServer } from "../src/testing/FakeSlackServer.ts";

/** Наполняет `#general` сообщениями всех видов: на них видно, как лента рисует каждый. */
export async function fillWithEveryKind(slack: FakeSlackServer): Promise<void> {
    slack.images.set("ada.png", await svg(72, 72, face("#e9a23b", "#3b2a63")));
    slack.images.set("grace.png", await svg(72, 72, face("#5fb8a5", "#7a2d2d")));
    slack.images.set("chart.png", await svg(720, 360, chart()));
    slack.avatars.set("ada", slack.imageUrl("ada.png"));
    slack.avatars.set("grace", slack.imageUrl("grace.png"));

    const id = async (user: "ada" | "grace"): Promise<string> =>
        String((await slack.call(user, "auth.test", {}))["user_id"]);
    const [ada, grace] = [await id("ada"), await id("grace")];
    const extend = async (user: "ada" | "grace", text: string, extra: object): Promise<string> => {
        const ts = await slack.post(user, text);
        slack.extras.set(ts, extra);
        return ts;
    };

    await extend("grace", `<@${grace}> has joined the channel`, { subtype: "channel_join" });
    const plan = await extend("grace", "-", {
        blocks: [
            {
                type: "rich_text",
                elements: [
                    {
                        type: "rich_text_section",
                        elements: [
                            { type: "user", user_id: ada },
                            { type: "text", text: " the release is " },
                            { type: "text", text: "almost", style: { italic: true } },
                            { type: "text", text: " ready " },
                            { type: "emoji", name: "tada" },
                            { type: "text", text: ". What is left, see " },
                            { type: "link", url: "https://example.com/release/12", text: "the checklist" },
                            { type: "text", text: ":\n" },
                        ],
                    },
                    {
                        type: "rich_text_list",
                        style: "bullet",
                        elements: [
                            { type: "rich_text_section", elements: [{ type: "text", text: "update the changelog" }] },
                            {
                                type: "rich_text_section",
                                elements: [
                                    { type: "text", text: "run " },
                                    { type: "text", text: "npm run check", style: { code: true } },
                                    {
                                        type: "text",
                                        text: " on a clean checkout, because the last time it passed only thanks to a stale cache",
                                    },
                                ],
                            },
                        ],
                    },
                    {
                        type: "rich_text_list",
                        style: "ordered",
                        indent: 1,
                        elements: [
                            { type: "rich_text_section", elements: [{ type: "text", text: "Node 24" }] },
                            { type: "rich_text_section", elements: [{ type: "text", text: "Node 26" }] },
                        ],
                    },
                ],
            },
        ],
    });
    const react = async (user: "ada" | "grace", name: string): Promise<void> => {
        await slack.call(user, "reactions.add", { channel: slack.general, timestamp: plan, name });
    };
    slack.emoji.push("party-parrot", "shipit");
    await react("grace", "+1");
    await react("ada", "+1");
    await react("grace", "party-parrot");
    await react("grace", "wave::skin-tone-4");
    await extend(
        "ada",
        "&gt; on a clean checkout\nDone. The *old* config was ~broken~ misleading:\n```const retries = 3;\nconst timeout = 30_000; // ms```",
        { edited: { user: ada, ts: "1" } },
    );
    await extend("ada", "The graph for the last week", {
        files: [
            {
                name: "latency.png",
                title: "latency.png",
                pretty_type: "PNG",
                size: 48_300,
                permalink: "https://fake.slack.com/files/latency",
                thumb_720: slack.imageUrl("chart.png"),
                thumb_720_w: 720,
                thumb_720_h: 360,
            },
            {
                name: "report.pdf",
                title: "Weekly report",
                pretty_type: "PDF",
                size: 2_400_000,
                permalink: "https://fake.slack.com/files/report",
            },
        ],
    });
    await extend("grace", "-", {
        text: "",
        user: undefined,
        username: "Build Bot",
        bot_id: "B1",
        subtype: "bot_message",
        attachments: [
            {
                color: "danger",
                title: "Nightly build #42 failed",
                title_link: "https://example.com/builds/42",
                text: "2 of 318 tests failed on `main`",
                fields: [{ title: "Branch", value: "main" }],
                footer: "CI",
            },
        ],
        blocks: [
            { type: "header", text: { type: "plain_text", text: "Nightly build" } },
            { type: "divider" },
            {
                type: "actions",
                elements: [
                    { type: "button", text: { type: "plain_text", text: "Retry" } },
                    { type: "button", text: { type: "plain_text", text: "Logs" }, url: "https://example.com/logs/42" },
                ],
            },
        ],
    });
}

async function svg(width: number, height: number, content: string): Promise<Buffer> {
    const source = `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}">${content}</svg>`;
    return await sharp(Buffer.from(source)).png().toBuffer();
}

function face(background: string, hair: string): string {
    return `<rect width="72" height="72" fill="${background}"/><rect width="72" height="24" fill="${hair}"/>
        <circle cx="36" cy="38" r="20" fill="#f3cfb3"/><rect x="14" y="60" width="44" height="12" fill="${hair}"/>`;
}

function chart(): string {
    const bars = [120, 180, 90, 240, 300, 210, 150].map(
        (height, index) =>
            `<rect x="${40 + index * 95}" y="${340 - height}" width="65" height="${height}" fill="hsl(${200 + index * 22},70%,55%)"/>`,
    );
    return `<rect width="720" height="360" fill="#1d2433"/>${bars.join("")}<rect x="20" y="340" width="680" height="4" fill="#dde"/>`;
}
