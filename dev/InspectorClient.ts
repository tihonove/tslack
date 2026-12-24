import { once } from "node:events";

import type {
    CaptureFrameResult,
    GetDocumentResult,
    InspectorResponse,
    NodeSnapshot,
    WaitForIdleResult,
} from "@tuidom/inspector/protocol";
import { WebSocket } from "ws";

/** Клиент инспектора: дерево и кадр окна как данные, клавиши и текст – в окно. */
export class InspectorClient implements Disposable {
    private readonly socket: WebSocket;
    private nextId = 1;

    private constructor(socket: WebSocket) {
        this.socket = socket;
    }

    public static async connect(url: string): Promise<InspectorClient> {
        const socket = new WebSocket(url);
        await once(socket, "open");
        return new InspectorClient(socket);
    }

    /** Все элементы окна, родитель раньше детей. */
    public async nodes(): Promise<NodeSnapshot[]> {
        const { root } = await this.request<GetDocumentResult>("TUIDom.getDocument");
        const flatten = (node: NodeSnapshot): NodeSnapshot[] => [node, ...node.children.flatMap(flatten)];
        return root === null ? [] : flatten(root);
    }

    /** Экран построчно, без пробелов справа. Доступен только окну в памяти. */
    public async screen(): Promise<string[]> {
        const { frame } = await this.request<CaptureFrameResult>("TUIDom.captureFrame");
        return Array.from({ length: frame.rows }, (_, row) =>
            frame.cells
                .slice(row * frame.cols, (row + 1) * frame.cols)
                .map(({ char, width }) => (width === 0 ? "" : char))
                .join("")
                .trimEnd(),
        );
    }

    /** Нажимает клавишу (`a`, `Enter`, `Ctrl+C`) и ждёт, пока окно дорисует. */
    public async key(name: string): Promise<void> {
        await this.request("TUIDom.sendKey", { name });
        await this.idle();
    }

    /** Вставляет текст одним куском. */
    public async text(text: string): Promise<void> {
        await this.request("TUIDom.sendText", { text });
        await this.idle();
    }

    /** Закрывает окно. */
    public async stop(): Promise<void> {
        await this.request("TUIDom.shutdown");
    }

    public [Symbol.dispose](): void {
        this.socket.terminate();
    }

    private async idle(): Promise<void> {
        const { idle } = await this.request<WaitForIdleResult>("TUIDom.waitForIdle", {});
        if (!idle) throw new Error("окно не перестаёт перерисовываться");
    }

    private request<T>(method: string, params: object = {}): Promise<T> {
        const id = this.nextId++;
        return new Promise<T>((resolve, reject) => {
            const finish = (action: () => void): void => {
                this.socket.off("message", onMessage);
                this.socket.off("close", onClose);
                action();
            };
            const onClose = (): void => finish(() => reject(new Error(`${method}: окно закрылось`)));
            const onMessage = (data: Buffer): void => {
                const response = JSON.parse(data.toString()) as InspectorResponse;
                if (response.id !== id) return;
                finish(() =>
                    "error" in response
                        ? reject(new Error(`${method}: ${response.error.message}`))
                        : resolve(response.result as T),
                );
            };
            this.socket.on("message", onMessage);
            this.socket.on("close", onClose);
            this.socket.send(JSON.stringify({ id, method, params }));
        });
    }
}
