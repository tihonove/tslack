import { ClockDIToken, type IClock } from "../../common/Clock.ts";
import { token } from "../../di/Container.ts";
import {
    type AuthStatus,
    type LoginMethod,
    type LoginResult,
    RpcError,
    type SignedInStatus,
} from "../../protocol/Protocol.ts";
import { type DaemonConfig, DaemonConfigDIToken } from "../DaemonConfig.ts";
import { Log, LogDIToken } from "../Log.ts";
import { type ISlackApi, SlackApiDIToken, type SlackCredentials } from "../slack/SlackApi.ts";

import { BrowserSessionDIToken, type IBrowserSession } from "./BrowserSession.ts";
import { type Session, SessionStore, SessionStoreDIToken } from "./SessionStore.ts";

const BROWSER_POLL_MS = 1500;
const BROWSER_WAIT_MS = 10 * 60 * 1000;

export class AuthService {
    public static dependencies = [
        SessionStoreDIToken,
        SlackApiDIToken,
        BrowserSessionDIToken,
        DaemonConfigDIToken,
        LogDIToken,
        ClockDIToken,
    ] as const;

    private readonly store: SessionStore;
    private readonly slack: ISlackApi;
    private readonly browser: IBrowserSession;
    private readonly config: DaemonConfig;
    private readonly log: Log;
    private readonly clock: IClock;
    private session: Session | null;
    private readonly listeners = new Set<(status: AuthStatus) => void>();

    public constructor(
        store: SessionStore,
        slack: ISlackApi,
        browser: IBrowserSession,
        config: DaemonConfig,
        log: Log,
        clock: IClock,
    ) {
        this.store = store;
        this.slack = slack;
        this.browser = browser;
        this.config = config;
        this.log = log;
        this.clock = clock;
        this.session = store.load();
        this.logStatus();
    }

    public get status(): AuthStatus {
        return this.session === null ? { state: "signedOut", team: null, user: null } : signedInStatus(this.session);
    }

    public get methods(): readonly LoginMethod[] {
        const methods: LoginMethod[] = [{ id: "browser", title: "Сессия из terminal-browser" }];
        if (this.config.emulatorToken !== null) methods.push({ id: "emulator", title: "Поддельный Slack" });
        return methods;
    }

    public onChanged(listener: (status: AuthStatus) => void): void {
        this.listeners.add(listener);
    }

    /** `cancelled` опрашивается, пока вход ждёт браузер. */
    public async login(
        method: string,
        wait: boolean,
        team: string | null,
        cancelled: () => boolean,
    ): Promise<LoginResult> {
        if (method === "emulator" && this.config.emulatorToken !== null) {
            return await this.complete({ token: this.config.emulatorToken, cookie: null, userAgent: null });
        }
        if (method !== "browser") throw new RpcError("unknown_login_method", `Нет способа входа ${method}`);

        const deadline = this.clock.now() + BROWSER_WAIT_MS;
        let rejected: string | null = null;
        for (;;) {
            const data = await this.browser.read();
            if (data !== null) {
                const { teams, cookie, userAgent } = data;
                const chosen = teams.length === 1 ? teams[0] : teams.find(({ id }) => id === team);
                if (chosen === undefined) {
                    return { kind: "chooseTeam", teams: teams.map(({ id, name }) => ({ id, name })) };
                }
                const session = `${chosen.token} ${cookie}`;
                if (session !== rejected) {
                    try {
                        return await this.complete({ token: chosen.token, cookie, userAgent });
                    } catch (error) {
                        if (!(error instanceof RpcError) || error.code !== "auth_expired") throw error;
                        // В браузере осталась старая сессия: ждём новую и не дёргаем Slack тем же токеном.
                        rejected = session;
                    }
                }
            }
            if (!wait) return { kind: "openBrowser", url: this.config.slackWebUrl };
            if (cancelled() || this.clock.now() >= deadline) {
                throw new RpcError("login_timeout", "Не дождался входа в Slack в браузере");
            }
            await this.clock.sleep(BROWSER_POLL_MS);
        }
    }

    public logout(): AuthStatus {
        this.store.clear();
        this.setSession(null);
        return this.status;
    }

    /** Выполняет запрос к Slack от имени вошедшего пользователя. */
    public async withCredentials<T>(request: (credentials: SlackCredentials) => Promise<T>): Promise<T> {
        const session = this.session;
        if (session === null || session.expired) {
            throw new RpcError("not_signed_in", "Нет входа в Slack. Выполни tslack login");
        }
        try {
            return await request(session.credentials);
        } catch (error) {
            if (error instanceof RpcError && error.code === "auth_expired" && this.session === session) {
                const expired = { ...session, expired: true };
                this.store.save(expired);
                this.setSession(expired);
            }
            throw error;
        }
    }

    private async complete(credentials: SlackCredentials): Promise<LoginResult> {
        const identity = await this.slack.authTest(credentials);
        const session: Session = { credentials, team: identity.team, user: identity.user, expired: false };
        this.store.save(session);
        this.setSession(session);
        return { kind: "done", status: signedInStatus(session) };
    }

    private setSession(session: Session | null): void {
        this.session = session;
        this.logStatus();
        for (const listener of this.listeners) {
            listener(this.status);
        }
    }

    private logStatus(): void {
        const { status } = this;
        this.log.write(
            `auth: ${status.state}${status.state === "signedOut" ? "" : ` (${status.user} in ${status.team})`}`,
        );
    }
}

function signedInStatus({ team, user, expired }: Session): SignedInStatus {
    return { state: expired ? "expired" : "signedIn", team, user };
}

export const AuthServiceDIToken = token<AuthService>("AuthService");
