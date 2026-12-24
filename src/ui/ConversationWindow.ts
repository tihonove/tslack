import { TuiApplication } from "@tuidom/core/dom/tuiApplication";
import { BodyElement } from "@tuidom/elements/body/bodyElement";
import { TextLabelElement } from "@tuidom/elements/text/textLabelElement";
import { NodeTerminalBackend } from "@tuidom/terminal-backend/nodeTerminalBackend";

import type { IDaemonClient } from "../client/DaemonClient.ts";
import { RpcError } from "../protocol/Protocol.ts";
import { ConversationModel } from "./ConversationModel.ts";
import { ConversationView } from "./ConversationView.ts";

const HINTS = " Tab – лента/ответ · Enter – отправить · r – обновить · q – выход";

/** Окно на весь терминал с одной лентой: канал или тред. */
export class ConversationWindow {
    private readonly client: IDaemonClient;

    public constructor(client: IDaemonClient) {
        this.client = client;
    }

    /** Завершается, когда пользователь закрыл окно. */
    public async run(target: string, thread: boolean): Promise<void> {
        if (!process.stdin.isTTY || !process.stdout.isTTY) {
            throw new RpcError("no_terminal", "Окну нужен терминал");
        }
        const model = new ConversationModel(this.client, target, thread);
        const view = new ConversationView(model, { composer: true });
        const header = new TextLabelElement("");
        const body = new BodyElement();
        body.setMenuBar(header);
        body.setContent(view);
        body.setStatusBar(new TextLabelElement(HINTS));
        model.onChange(() => {
            body.title = model.title;
            header.setText(` ${model.title}`);
        });

        const backend = new NodeTerminalBackend();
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
            void model.load();
        });

        backend.teardown();
        model.dispose();
    }
}
