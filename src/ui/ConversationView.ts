import { StyleFlags } from "@tuidom/core/common/styleFlags";
import { InputElement } from "@tuidom/elements/inputbox/inputElement";
import { vflexFill, vflexFit, VFlexElement } from "@tuidom/elements/layout/vFlexElement";
import { ListViewElement } from "@tuidom/elements/list/listViewElement";
import { TextLabelElement } from "@tuidom/elements/text/textLabelElement";

import type { Message } from "../protocol/Protocol.ts";
import type { ConversationModel } from "./ConversationModel.ts";

export interface ConversationViewOptions {
    /** Показывать поле ответа. */
    readonly composer: boolean;
}

/**
 * Лента канала или треда с необязательным полем ответа. Про окно, демон и выход не знает:
 * всё берёт из модели, поэтому встаёт в любое место интерфейса.
 */
export class ConversationView extends VFlexElement {
    /** Список сообщений: владелец вешает на него свои клавиши. */
    public readonly list = new ListViewElement({ typeahead: false });
    public readonly input = new InputElement();

    private readonly model: ConversationModel;
    private readonly status = new TextLabelElement("");
    private shownLastTs: string | null = null;

    public constructor(model: ConversationModel, options: ConversationViewOptions) {
        super();
        this.model = model;
        this.list.focusable = true;
        this.addChild(this.list, { width: "fill", height: vflexFill() });
        this.addChild(this.status, { width: "fill", height: vflexFit() });
        if (options.composer) {
            this.input.placeholder = "Ответить…";
            this.input.addEventListener("keydown", (event) => {
                if (event.key === "Enter") void this.submit();
                if (event.key === "Escape") this.list.focus();
            });
            this.addChild(this.input, { width: "fill", height: vflexFit() });
        }
        model.onChange(() => this.sync());
        this.sync();
    }

    private async submit(): Promise<void> {
        const text = this.input.inputState.value.trim();
        if (text === "") return;
        if (await this.model.send(text)) {
            this.input.inputState.value = "";
            this.input.markDirty();
        }
    }

    private sync(): void {
        const { messages, loading, error } = this.model;
        const cursor = this.list.getCursorElement()?.id;
        this.list.clear();
        for (const message of messages) {
            this.list.appendRow(this.row(message), { height: "auto" });
        }
        const lastTs = messages.at(-1)?.ts ?? null;
        if (lastTs !== null && (lastTs !== this.shownLastTs || cursor === undefined)) {
            // Новое сообщение – лента прокручивается к нему.
            this.list.focusLast();
        } else if (cursor !== undefined) {
            this.list.setCursorTo(cursor);
        }
        this.shownLastTs = lastTs;

        this.status.setText(error ?? (loading ? "Загрузка…" : messages.length === 0 ? "Сообщений нет" : ""));
        this.markDirty();
    }

    private row(message: Message): TextLabelElement {
        const replies = message.replyCount > 0 ? `  ↳ ${message.replyCount}` : "";
        const header = `${message.author}  ${formatTime(message.ts)}${replies}`;
        const label = new TextLabelElement(`${header}\n${message.text}\n`);
        label.id = `message-${message.ts}`;
        label.wrap = true;
        for (let index = 0; index < header.length; index++) {
            label.setCharStyle(index, { style: index < message.author.length ? StyleFlags.Bold : StyleFlags.Dim });
        }
        return label;
    }
}

function formatTime(ts: string): string {
    const date = new Date(Number(ts) * 1000);
    const time = date.toLocaleTimeString("ru-RU", { hour: "2-digit", minute: "2-digit" });
    const today = date.toDateString() === new Date().toDateString();
    return today ? time : `${date.toLocaleDateString("ru-RU", { day: "2-digit", month: "2-digit" })} ${time}`;
}
