import { InputElement } from "@tuidom/elements/inputbox/inputElement";
import { VFlexElement, vflexFill, vflexFit } from "@tuidom/elements/layout/vFlexElement";
import { TextLabelElement } from "@tuidom/elements/text/textLabelElement";

import type { IClock } from "../common/Clock.ts";
import type { Message } from "../protocol/Protocol.ts";

import type { ConversationModel } from "./ConversationModel.ts";
import type { ImageLoader } from "./ImageLoader.ts";
import { MessageFeedElement } from "./MessageFeedElement.ts";
import { MessageItem, messageLinks, type MessagePlace } from "./MessageItem.ts";

export interface ConversationViewOptions {
    /** Показывать поле ответа. */
    readonly composer: boolean;
    /** Терминал понимает OSC 8. */
    readonly hyperlinks: boolean;
}

/** Перерыв, после которого сообщение того же автора снова получает шапку. */
const SERIES_GAP_SECONDS = 5 * 60;

/**
 * Лента канала или треда с необязательным полем ответа. Про окно, демон и выход не знает:
 * всё берёт из модели, поэтому встаёт в любое место интерфейса.
 */
export class ConversationView extends VFlexElement {
    /** Лента сообщений: владелец вешает на неё свои клавиши. */
    public readonly feed = new MessageFeedElement();
    public readonly input = new InputElement();

    private readonly model: ConversationModel;
    private readonly images: ImageLoader;
    private readonly clock: IClock;
    private readonly hyperlinks: boolean;
    // Stryker disable next-line StringLiteral: конструктор сразу зовёт `sync`, начальный текст не виден
    private readonly status = new TextLabelElement("");
    // Stryker disable next-line ArrayDeclaration: конструктор сразу зовёт `sync`
    private items: readonly MessageItem[] = [];

    public constructor(model: ConversationModel, options: ConversationViewOptions, images: ImageLoader, clock: IClock) {
        super();
        this.model = model;
        this.images = images;
        this.clock = clock;
        this.hyperlinks = options.hyperlinks;
        this.addChild(this.feed, { width: "fill", height: vflexFill() });
        this.addChild(this.status, { width: "fill", height: vflexFit() });
        if (options.composer) {
            this.input.placeholder = "Ответить…";
            this.input.addEventListener("keydown", (event) => {
                if (event.key === "Enter") void this.submit();
                if (event.key === "Escape") this.feed.focus();
            });
            this.addChild(this.input, { width: "fill", height: vflexFit() });
        }
        model.onChange(() => this.sync());
        images.onChange(() => this.feed.markDirty());
        this.sync();
    }

    /** Ссылки сообщения под курсором. */
    public get currentLinks(): readonly string[] {
        const current = this.items.find(({ id }) => id === this.feed.cursorId);
        return current === undefined ? [] : messageLinks(current.message.blocks);
    }

    private async submit(): Promise<void> {
        const text = this.input.inputState.value.trim();
        if (text === "") return;
        if (await this.model.send(text)) {
            this.input.inputState.value = "";
            this.input.markDirty();
            this.feed.scrollToEnd();
        }
    }

    private sync(): void {
        const { messages, loading, error } = this.model;
        const now = this.clock.now();
        this.items = messages.map(
            (message, index) =>
                new MessageItem(message, placeOf(message, messages[index - 1], now), this.images, this.hyperlinks),
        );
        this.feed.setItems(this.items);
        this.status.setText(error ?? (loading ? "Загрузка…" : messages.length === 0 ? "Сообщений нет" : ""));
    }
}

function placeOf(message: Message, previous: Message | undefined, now: number): MessagePlace {
    const day = dayLabel(message.ts, now);
    const isNewDay = previous === undefined || dayLabel(previous.ts, now) !== day;
    return {
        day: isNewDay ? day : null,
        time: dateOf(message.ts).toLocaleTimeString("ru-RU", { hour: "2-digit", minute: "2-digit" }),
        continues:
            !isNewDay &&
            previous.kind === message.kind &&
            (message.kind === "system" ||
                (previous.author.id === message.author.id &&
                    Number(message.ts) - Number(previous.ts) < SERIES_GAP_SECONDS)),
        first: previous === undefined,
    };
}

function dayLabel(ts: string, now: number): string {
    const date = dateOf(ts);
    const today = new Date(now);
    if (date.toDateString() === today.toDateString()) return "Сегодня";
    const year = date.getFullYear() === today.getFullYear() ? "" : ` ${date.getFullYear()}`;
    return `${date.toLocaleDateString("ru-RU", { day: "numeric", month: "long" })}${year}`;
}

function dateOf(ts: string): Date {
    return new Date(Number(ts) * 1000);
}
