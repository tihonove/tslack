import { TuiApplication } from "@tuidom/core/dom/tuiApplication";
import { BodyElement } from "@tuidom/elements/body/bodyElement";
import { TextLabelElement } from "@tuidom/elements/text/textLabelElement";

import type { IDaemonClient } from "../client/DaemonClient.ts";
import { ClockDIToken, type IClock } from "../common/Clock.ts";
import { token } from "../di/Container.ts";

import { ConversationModel } from "./ConversationModel.ts";
import { ConversationView } from "./ConversationView.ts";
import { type IWindowHost, WindowHostDIToken } from "./WindowHost.ts";

const HINTS = " Tab – лента/ответ · Enter – отправить · r – обновить · q – выход";

/** Окно на весь терминал с одной лентой: канал или тред. */
export class ConversationWindow {
    public static dependencies = [WindowHostDIToken, ClockDIToken] as const;

    private readonly host: IWindowHost;
    private readonly clock: IClock;

    public constructor(host: IWindowHost, clock: IClock) {
        this.host = host;
        this.clock = clock;
    }

    /** Завершается, когда пользователь закрыл окно. */
    public async run(client: IDaemonClient, target: string, thread: boolean): Promise<void> {
        const backend = this.host.createBackend();
        const model = new ConversationModel(client, target, thread);
        const view = new ConversationView(model, { composer: true }, this.clock);
        const header = new TextLabelElement("");
        const body = new BodyElement();
        body.setMenuBar(header);
        body.setContent(view);
        body.setStatusBar(new TextLabelElement(HINTS));
        model.onChange(() => {
            body.title = model.title;
            header.setText(` ${model.title}`);
        });

        const app = new TuiApplication(backend);
        app.root = body;

        await new Promise<void>((resolve) => {
            view.list.addEventListener("keydown", (event) => {
                if (event.key === "q") resolve();
                if (event.key === "r") void model.load();
            });
            // С протоколом Kitty Ctrl+C приходит событием, а не сигналом.
            backend.onInput((event) => {
                if (event.ctrlKey && event.key === "c") resolve();
            });
            app.run();
            view.list.focus();
            this.host.onStarted(app);
            void model.load();
        });

        backend.teardown();
        model.dispose();
    }
}

export const ConversationWindowDIToken = token<ConversationWindow>("ConversationWindow");
