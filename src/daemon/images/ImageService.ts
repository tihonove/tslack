import sharp from "sharp";

import { token } from "../../di/Container.ts";
import { type ImageFormat, RpcError } from "../../protocol/Protocol.ts";
import { AuthService, AuthServiceDIToken } from "../auth/AuthService.ts";
import { type ISlackApi, SlackApiDIToken } from "../slack/SlackApi.ts";

const CACHE_SIZE = 300;

/** Скачивает картинки Slack и приводит их к размеру, который нужен окну. Последние держит в памяти. */
export class ImageService {
    public static dependencies = [AuthServiceDIToken, SlackApiDIToken] as const;

    private readonly auth: AuthService;
    private readonly slack: ISlackApi;
    private readonly cache = new Map<string, Promise<Buffer>>();

    public constructor(auth: AuthService, slack: ISlackApi) {
        this.auth = auth;
        this.slack = slack;
        auth.onChanged(() => this.cache.clear());
    }

    /** `RpcError` с кодом `image_failed`, если картинки нет или она не читается. */
    public async load(url: string, width: number, height: number, format: ImageFormat): Promise<Buffer> {
        const key = `${format} ${width}x${height} ${url}`;
        const cached = this.cache.get(key);
        // Запись переезжает в конец: вытесняется та, которую дольше всех не спрашивали.
        this.cache.delete(key);
        const image = cached ?? this.render(url, width, height, format);
        this.cache.set(key, image);
        for (const oldest of [...this.cache.keys()].slice(0, -CACHE_SIZE)) this.cache.delete(oldest);
        try {
            return await image;
        } catch (error) {
            // Следующий запрос попробует снова.
            if (this.cache.get(key) === image) this.cache.delete(key);
            throw error;
        }
    }

    private async render(url: string, width: number, height: number, format: ImageFormat): Promise<Buffer> {
        const source = await this.auth.withCredentials((credentials) => this.slack.download(credentials, url));
        try {
            const image = sharp(source).rotate().resize(width, height, { fit: "fill" });
            return format === "png"
                ? await image.png().toBuffer()
                : await image.flatten().toColourspace("srgb").raw().toBuffer();
        } catch {
            throw new RpcError("image_failed", "Картинка не читается");
        }
    }
}

export const ImageServiceDIToken = token<ImageService>("ImageService");
