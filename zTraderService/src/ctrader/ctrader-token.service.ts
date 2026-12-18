import { Injectable, Logger, OnModuleDestroy, OnModuleInit, Optional } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { EventEmitter2 } from '@nestjs/event-emitter';
import { createHash } from 'crypto';
import * as fs from 'fs';
import * as path from 'path';
import { errorMessage } from '../common/utils/errors';
import { CtraderIdentityService } from './ctrader-identity.service';

/**
 * Where a refresh token is exchanged. A constant on purpose: an override would let whoever can set
 * one variable collect the refresh token and the application secret.
 */
const TOKEN_URL = 'https://openapi.ctrader.com/apps/token';
const STORE_NAME = 'ctrader-token.json';
const REQUEST_TIMEOUT_MS = 20_000;
/** no more than one renewal attempt in this time, whatever asks for it */
const MIN_ATTEMPT_GAP_MS = 10 * 60_000;
/** a token whose expiry is known is renewed once it has less than this left */
const RENEW_BEFORE_EXPIRY_MS = 5 * 24 * 3_600_000;
const FIRST_CHECK_AFTER_MS = 60_000;
const CHECK_EVERY_MS = 6 * 3_600_000;
/** a renewal that keeps failing is reported to the listeners (Telegram) this often, not every attempt */
const FAILURE_NOTICE_GAP_MS = 6 * 3_600_000;
/** a report made before the listeners exist (start-up) is repeated once after this */
const NOTICE_RETRY_MS = 30_000;
/** a renewed pair that could not be written to the store is written again this often until it is */
const SAVE_RETRY_MS = 5 * 60_000;
/** a token the broker issued less than this ago and rejects all the same is not renewed again */
const REJECTED_FRESH_HOLD_MS = 6 * 3_600_000;
/** ...and in its first minutes that is not reported either: the sign-in is simply tried again */
const REJECTED_FRESH_GRACE_MS = 2 * 60_000;

/** sign-in errors that mean "this access token is no longer accepted" (ProtoOAErrorCode) */
const ACCESS_TOKEN_ERRORS: ReadonlySet<string> = new Set(['CH_ACCESS_TOKEN_INVALID', 'OA_AUTH_TOKEN_EXPIRED']);

export function isAccessTokenError(errorCode: unknown): boolean {
    return typeof errorCode === 'string' && ACCESS_TOKEN_ERRORS.has(errorCode);
}

/** emitted for every renewal and for a failed one (at most one failure every six hours) */
export const CTRADER_TOKEN_EVENT = 'ctrader.token';

export type CtraderTokenRefreshReason = 'sign-in' | 'expiry';

export interface CtraderTokenEvent {
    kind: 'refreshed' | 'refresh_failed';
    reason: CtraderTokenRefreshReason;
    /** a plain sentence for a log line or a chat message: it never contains a token */
    message: string;
    expiresAt: string | null;
}

export interface CtraderTokenStatus {
    /** 'account' = the tokens kept with an account saved in the app */
    source: 'store' | 'environment' | 'account';
    expiresAt: string | null;
    refreshedAt: string | null;
    /** false = no refresh token is known, so the access token cannot be renewed */
    canRefresh: boolean;
    /** true = a renewed pair could not be written to the store yet (it is retried) */
    unsaved: boolean;
}

interface TokenPair {
    accessToken: string;
    refreshToken: string;
    expiresAt: string | null;
    refreshedAt: string | null;
    source: 'store' | 'environment' | 'account';
}

interface StoreFile {
    accessToken: string;
    refreshToken: string;
    expiresAt: string | null;
    refreshedAt: string | null;
    /** which ACCESS_TOKEN the environment held when this was written (a hash, see `load`) */
    envFingerprint?: string;
}

/** the renewal is impossible with this refresh token (none, or the broker refuses it): trying again will not help */
class RenewalRefused extends Error {}

type Fetch = (url: string, init: RequestInit) => Promise<Response>;
const realFetch: Fetch = (url, init) => fetch(url, init);

const trimmed = (v: unknown): string => (typeof v === 'string' ? v.trim() : '');

/**
 * The single source of the cTrader access token, and the only code that renews it.
 *
 * The access token lasts about 30 days. Until 2 Dec 2026 it was a static environment value: when it
 * ran out, the sign-in failed with CH_ACCESS_TOKEN_INVALID once a minute and the bot was blind until
 * somebody exchanged the refresh token by hand.
 *
 *  - The token comes from the store file when there is one, otherwise from ACCESS_TOKEN /
 *    REFRESH_TOKEN. The store is `ctrader-token.json` next to GOLD_SETTINGS_FILE (the data volume),
 *    or CTRADER_TOKEN_FILE.
 *  - A renewal rotates the refresh token: the old one is dead the moment the broker answers. The new
 *    pair is therefore written to the store (atomically, mode 0600) before anything uses it, and the
 *    store directory is proven writable before the old refresh token is spent.
 *  - It renews when the sign-in is rejected for the token (`renewAfterRejectedSignIn`, called by
 *    CtraderService) and when a known expiry is less than five days away (a timer). A token from the
 *    environment has no known expiry, so only the first of the two applies to it.
 *  - Never more than one attempt in ten minutes, and a token the broker has just issued and rejects
 *    all the same is not renewed again for six hours (another renewal would not cure that).
 *  - No token ever reaches a log line or an event.
 *  - An account saved in the app that has its own tokens (CtraderIdentityService) keeps them on its
 *    record: they are read from there, renewed by the same rules, and written back there, sealed.
 *    The store file and ACCESS_TOKEN / REFRESH_TOKEN are then neither read nor written. Without
 *    such an account nothing here differs from before.
 *  - Such an account may also have its own Open API application: its tokens are then exchanged
 *    with that application's client id and secret, not with APP_ID / APP_SECRET. An account with
 *    its own application always has its own tokens, so the store file (the server's chain, tied to
 *    the server's application) is never renewed under another application.
 */
@Injectable()
export class CtraderTokenService implements OnModuleInit, OnModuleDestroy {
    private readonly logger = new Logger(CtraderTokenService.name);
    private pair: TokenPair | null = null;
    private inFlight: Promise<boolean> | null = null;
    private lastAttemptAt: number | null = null;
    private lastFailureNoticeAt: number | null = null;
    /** the store's pair, while a pair set by hand in the environment is being tried instead of it */
    private setAside: TokenPair | null = null;
    /** a renewed pair that is in memory only because the store could not be written */
    private unsaved = false;
    private firstCheck?: NodeJS.Timeout;
    private checkInterval?: NodeJS.Timeout;
    private noticeRetry?: NodeJS.Timeout;
    private saveRetry?: NodeJS.Timeout;

    /** the HTTP call and the clock, replaced by the tests: no test may reach the real endpoint */
    private http: Fetch = realFetch;
    private now: () => number = () => Date.now();

    constructor(
        private readonly config: ConfigService,
        private readonly events: EventEmitter2,
        /** absent (a service built by hand in a test) = the tokens of the environment, as before */
        @Optional() private readonly identity?: CtraderIdentityService,
    ) {}

    onModuleInit(): void | Promise<void> {
        // which account runs decides where the tokens come from: known once the identity is read
        if (this.identity) return this.identity.ready().then(() => this.start());
        this.start();
    }

    private start() {
        // an account that cannot be used (see CtraderIdentityService.blocked) has no token to speak of
        if (this.identity?.blocked) return;
        const s = this.status();
        const from =
            s.source === 'account'
                ? this.storeLabel
                : s.source === 'store'
                  ? `the store (${this.storeLabel})`
                  : 'the environment';
        const until = s.expiresAt
            ? `valid until ${s.expiresAt}`
            : 'expiry unknown: it is renewed when cTrader rejects it';
        this.logger.log(`cTrader access token from ${from}, ${until}`);
        if (this.accessToken && !s.canRefresh) {
            this.logger.warn(
                this.identity?.ownTokens
                    ? `No refresh token is saved with ${this.storeLabel}: its access token cannot be renewed, and sign-in stops when it expires`
                    : 'No REFRESH_TOKEN: the cTrader access token cannot be renewed, and sign-in stops when it expires',
            );
        }
        this.firstCheck = setTimeout(() => void this.check(), FIRST_CHECK_AFTER_MS);
        this.checkInterval = setInterval(() => void this.check(), CHECK_EVERY_MS);
        this.firstCheck.unref();
        this.checkInterval.unref();
    }

    onModuleDestroy() {
        if (this.firstCheck) clearTimeout(this.firstCheck);
        if (this.checkInterval) clearInterval(this.checkInterval);
        if (this.noticeRetry) clearTimeout(this.noticeRetry);
        if (this.saveRetry) clearTimeout(this.saveRetry);
    }

    /** the access token to sign in with ('' when none is configured) */
    get accessToken(): string {
        return this.current().accessToken;
    }

    /** where the token comes from and how long it lasts: no secret in it */
    status(): CtraderTokenStatus {
        const p = this.current();
        return {
            source: p.source,
            expiresAt: p.expiresAt,
            refreshedAt: p.refreshedAt,
            canRefresh: p.refreshToken !== '',
            unsaved: this.unsaved,
        };
    }

    /**
     * The sign-in with `rejectedToken` was rejected because of the access token. Resolves true when
     * another token is in place, so the caller can sign in again; false when nothing changed (the
     * attempt failed, the last one was less than ten minutes ago, or renewing would not help).
     */
    renewAfterRejectedSignIn(rejectedToken: string): Promise<boolean> {
        const p = this.current();
        // renewed while that sign-in was on its way: the new token has not been tried yet
        if (rejectedToken !== p.accessToken) return Promise.resolve(true);
        if (this.inFlight) return this.inFlight;
        const age = p.refreshedAt ? this.now() - Date.parse(p.refreshedAt) : Infinity;
        if (age < REJECTED_FRESH_HOLD_MS) {
            // said once per notice period, not on every failed sign-in (one a minute)
            if (age >= REJECTED_FRESH_GRACE_MS && this.failureNoticeDue()) {
                this.failed(
                    'sign-in',
                    p,
                    `cTrader rejects the token it issued at ${p.refreshedAt}, so renewing it again would not help. ` +
                        (this.identity?.ownTokens
                            ? 'Check that the token was granted for this account (its account id and mode, as saved in the app)'
                            : 'Check that the token was granted for this account (DEMO_ACCOUNT_ID / LIVE_ACCOUNT_ID, ' +
                              'CTRADER_ACCOUNT_MODE)'),
                    'The next renewal is tried six hours after the last one.',
                );
            }
            return Promise.resolve(false);
        }
        return this.attempt('sign-in');
    }

    /** the timer: renews a token that is close to a known expiry (and retries a save that failed) */
    async check(): Promise<boolean> {
        try {
            if (this.unsaved) this.saveAgain();
            const { expiresAt } = this.current();
            if (!expiresAt) return false;
            const left = Date.parse(expiresAt) - this.now();
            if (!(left < RENEW_BEFORE_EXPIRY_MS)) return false;
            return await this.attempt('expiry');
        } catch (e) {
            this.logger.error(`cTrader token check failed: ${this.scrub(errorMessage(e))}`);
            return false;
        }
    }

    private attempt(reason: CtraderTokenRefreshReason): Promise<boolean> {
        if (this.inFlight) return this.inFlight;
        const now = this.now();
        if (this.lastAttemptAt !== null && now - this.lastAttemptAt < MIN_ATTEMPT_GAP_MS) {
            const wait = Math.ceil((this.lastAttemptAt + MIN_ATTEMPT_GAP_MS - now) / 60_000);
            this.logger.debug(
                `cTrader token renewal skipped: the last attempt was under ten minutes ago (${wait} min left)`,
            );
            return Promise.resolve(false);
        }
        this.lastAttemptAt = now;
        this.inFlight = this.renew(reason).finally(() => {
            this.inFlight = null;
        });
        return this.inFlight;
    }

    private async renew(reason: CtraderTokenRefreshReason): Promise<boolean> {
        const before = this.current();
        let next: TokenPair;
        try {
            // the application the tokens were issued to: the running account's own, else the server's
            const own = this.identity?.ownApplication?.() ?? null;
            const clientId = own ? own.clientId : trimmed(this.config.get('APP_ID'));
            const clientSecret = own ? own.clientSecret : trimmed(this.config.get('APP_SECRET'));
            if (!before.refreshToken) {
                throw new RenewalRefused(
                    this.identity?.ownTokens
                        ? `no refresh token is saved with ${this.storeLabel}`
                        : 'no refresh token is configured (REFRESH_TOKEN)',
                );
            }
            if (!clientId || !clientSecret) throw new Error('APP_ID / APP_SECRET are not set');
            // the exchange kills the old refresh token: make sure the new one can be kept first
            await this.assertStoreWritable();
            next = await this.exchange(before.refreshToken, clientId, clientSecret);
        } catch (e) {
            const why = this.scrub(errorMessage(e));
            // The pair set by hand in the environment was tried before the store (see `load`). cTrader
            // rejects its access token and its refresh token cannot renew it: it is not newer after
            // all (an old value put back, say), and the pair in the store is the one to use.
            if (e instanceof RenewalRefused && this.setAside) {
                this.pair = this.setAside;
                this.setAside = null;
                this.logger.warn(
                    `ACCESS_TOKEN / REFRESH_TOKEN in the environment do not work (${why}): ` +
                        `using the pair saved in ${this.storeLabel} instead`,
                );
                return true;
            }
            this.failed(reason, before, why);
            return false;
        }
        this.setAside = null;
        // persist first, then use: the old pair is dead at the broker from here on
        try {
            await this.persist(next);
            this.unsaved = false;
        } catch (e) {
            // The directory was writable a moment ago and is not now. Dropping the pair would leave
            // no working token at all, so it is used from memory and the save is retried until it works.
            this.use(next);
            this.unsaved = true;
            this.saveAgainLater();
            const why = (e as NodeJS.ErrnoException)?.code ?? 'write failed';
            this.report(
                {
                    kind: 'refresh_failed',
                    reason,
                    expiresAt: next.expiresAt,
                    message:
                        `The cTrader access token was renewed but could not be saved to ${this.storeLabel} (${why}). ` +
                        'It is held in memory only: a restart before it is saved loses it, and sign-in then fails ' +
                        `until ${this.identity?.ownTokens ? 'new tokens are entered for the account in the app' : 'a new ACCESS_TOKEN and REFRESH_TOKEN are set by hand'}. The save is retried every five minutes.`,
                },
                true,
            );
            return true;
        }
        this.use(next);
        this.lastFailureNoticeAt = null;
        const why = reason === 'sign-in' ? 'cTrader rejected the old one' : 'the old one was close to its expiry';
        const until = next.expiresAt ? `valid until ${next.expiresAt}` : 'expiry not stated by the broker';
        this.report(
            {
                kind: 'refreshed',
                reason,
                expiresAt: next.expiresAt,
                message: `cTrader access token renewed (${why}), ${until}; saved to ${this.storeLabel}`,
            },
            true,
        );
        return true;
    }

    private failed(reason: CtraderTokenRefreshReason, before: TokenPair, why: string, retry?: string) {
        const consequence =
            reason === 'sign-in'
                ? 'cTrader is rejecting the current token, so the bot is not signed in: it cannot read prices, place ' +
                  `orders or manage open positions until a working token is in place. ${retry ?? 'It tries again every ten minutes.'}`
                : `The current token still works${before.expiresAt ? ` until ${before.expiresAt}` : ''}. When it ` +
                  'expires the sign-in stops and the bot can no longer see or manage the account. ' +
                  (retry ?? 'It tries again every six hours.');
        const notify = this.failureNoticeDue();
        if (notify) this.lastFailureNoticeAt = this.now();
        this.report(
            {
                kind: 'refresh_failed',
                reason,
                expiresAt: before.expiresAt,
                message:
                    `The cTrader access token could not be renewed: ${why}. ${consequence} ` +
                    (this.identity?.ownTokens
                        ? 'To fix it by hand, enter a new access token and refresh token for the account under Settings, cTrader account.'
                        : 'To fix it by hand, set a new ACCESS_TOKEN and REFRESH_TOKEN and restart.'),
            },
            notify,
        );
    }

    private failureNoticeDue(): boolean {
        return this.lastFailureNoticeAt === null || this.now() - this.lastFailureNoticeAt >= FAILURE_NOTICE_GAP_MS;
    }

    /** one log line always; the event (Telegram) only when `notify` */
    private report(e: CtraderTokenEvent, notify: boolean) {
        if (e.kind === 'refreshed') this.logger.log(e.message);
        else this.logger.error(e.message);
        if (!notify) return;
        if (this.events.emit(CTRADER_TOKEN_EVENT, e)) return;
        // nobody listens yet: a renewal during start-up can finish before the listeners are registered
        if (this.noticeRetry) clearTimeout(this.noticeRetry);
        this.noticeRetry = setTimeout(() => this.events.emit(CTRADER_TOKEN_EVENT, e), NOTICE_RETRY_MS);
        this.noticeRetry.unref();
    }

    /**
     * The exchange itself: a POST with the four fields as a form body, the shape of the renewal
     * that was done by hand on 30 Nov 2026 and worked. (A GET with the fields in the query string
     * worked on 30 Oct 2026 too; the body keeps the credentials out of the URL, where proxies log.)
     */
    private async exchange(refreshToken: string, clientId: string, clientSecret: string): Promise<TokenPair> {
        const form = new URLSearchParams({
            grant_type: 'refresh_token',
            refresh_token: refreshToken,
            client_id: clientId,
            client_secret: clientSecret,
        });
        // a test run that forgot to replace the HTTP call must not rotate anybody's real token
        if (this.http === realFetch && this.config.get('NODE_ENV') === 'test') {
            throw new Error('the token endpoint is never called under NODE_ENV=test');
        }
        let status: number;
        let text: string;
        try {
            const res = await this.http(TOKEN_URL, {
                method: 'POST',
                headers: { 'Content-Type': 'application/x-www-form-urlencoded', Accept: 'application/json' },
                body: form.toString(),
                signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
            });
            status = res.status;
            text = await res.text();
        } catch (e) {
            throw new Error(`the token endpoint could not be reached (${errorMessage(e)})`, { cause: e });
        }
        let body: Record<string, unknown> | null = null;
        try {
            const parsed: unknown = JSON.parse(text);
            if (parsed && typeof parsed === 'object' && !Array.isArray(parsed))
                body = parsed as Record<string, unknown>;
        } catch {
            /* not JSON: handled below */
        }
        const field = (...names: string[]): string => {
            for (const n of names) {
                const v = trimmed(body?.[n]);
                if (v) return v;
            }
            return '';
        };
        // the broker spells its fields both ways (accessToken and access_token), and so does this
        const errorCode = field('errorCode', 'error_code', 'error');
        if (errorCode) {
            const description = field('description', 'error_description').slice(0, 200);
            throw new RenewalRefused(
                `the broker refused the refresh token (${errorCode}${description ? `: ${description}` : ''})`,
            );
        }
        if (status < 200 || status >= 300) throw new Error(`the token endpoint answered HTTP ${status}`);
        if (!body) throw new Error('the token endpoint did not answer with a JSON object');
        const accessToken = field('accessToken', 'access_token');
        if (!accessToken) throw new Error('the answer carried no access token');
        const seconds = Number(body.expiresIn ?? body.expires_in);
        const now = this.now();
        return {
            accessToken,
            // an answer without a new refresh token leaves the old one in force (RFC 6749, section 6)
            refreshToken: field('refreshToken', 'refresh_token') || refreshToken,
            expiresAt: Number.isFinite(seconds) && seconds > 0 ? new Date(now + seconds * 1000).toISOString() : null,
            refreshedAt: new Date(now).toISOString(),
            source: this.identity?.ownTokens ? 'account' : 'store',
        };
    }

    // ---- the store ----

    private get storeFile(): string {
        const explicit = trimmed(this.config.get('CTRADER_TOKEN_FILE'));
        if (explicit) return path.resolve(explicit);
        const settings = trimmed(this.config.get('GOLD_SETTINGS_FILE')) || './data/runtime-settings.json';
        return path.join(path.dirname(path.resolve(settings)), STORE_NAME);
    }

    /** the store as it may appear in a log line: relative to the working directory, never a home path */
    private get storeLabel(): string {
        const account = this.identity?.ownTokens ? this.identity.saved : null;
        if (account) return `the record of the cTrader account "${account.label}" (in the app)`;
        const rel = path.relative(process.cwd(), this.storeFile);
        return rel && !rel.startsWith('..') && !path.isAbsolute(rel) ? rel : path.basename(this.storeFile);
    }

    private current(): TokenPair {
        // an account saved in the app with its own tokens: the pair on its record, held by the identity
        if (this.identity?.ownTokens) {
            const own = this.identity.ownPair();
            return {
                accessToken: own?.accessToken ?? '',
                refreshToken: own?.refreshToken ?? '',
                expiresAt: own?.expiresAt ?? null,
                refreshedAt: own?.refreshedAt ?? null,
                source: 'account',
            };
        }
        this.pair ??= this.load();
        return this.pair;
    }

    /** the pair in force from now on */
    private use(next: TokenPair) {
        if (this.identity?.ownTokens) this.identity.usePair(next);
        else this.pair = next;
    }

    /**
     * The access token of the server's own chain (the store file, else ACCESS_TOKEN), whichever
     * account runs, read without choosing or changing anything. For "Test connection" of an account
     * that signs in with the server's tokens. '' = none.
     */
    serverAccessToken(): string {
        if (!this.identity?.ownTokens) return this.current().accessToken;
        return this.readStore(true)?.accessToken || trimmed(this.config.get('ACCESS_TOKEN'));
    }

    /**
     * True when `token` is one of the server's own tokens (ACCESS_TOKEN / REFRESH_TOKEN, or the pair
     * in the store file), whichever account runs. Asked before tokens are saved with an account in
     * the app: one token chain kept in two places breaks at its first renewal, which rotates it.
     */
    isServerToken(token: string): boolean {
        const t = trimmed(token);
        if (!t) return false;
        // read without choosing a pair: load() decides between the store and the environment, and
        // that decision belongs to the start-up of the server's own chain, not to this question
        const stored = this.readStore(true);
        const known = [
            trimmed(this.config.get('ACCESS_TOKEN')),
            trimmed(this.config.get('REFRESH_TOKEN')),
            stored?.accessToken,
            stored?.refreshToken,
            this.pair?.accessToken,
            this.pair?.refreshToken,
            this.setAside?.accessToken,
            this.setAside?.refreshToken,
        ];
        return known.some((k) => !!k && k === t);
    }

    /**
     * The store wins over the environment: after the first renewal the environment values are dead
     * (the refresh token rotated). One exception, so that a broken chain can be mended without
     * touching the volume: when ACCESS_TOKEN is not the one the environment held when the store was
     * written, somebody has set a new token by hand, and that one is tried first. The store's pair is
     * set aside, not forgotten: `renew` goes back to it if the pair from the environment turns out
     * not to work.
     */
    private load(): TokenPair {
        const env: TokenPair = {
            accessToken: trimmed(this.config.get('ACCESS_TOKEN')),
            refreshToken: trimmed(this.config.get('REFRESH_TOKEN')),
            expiresAt: null,
            refreshedAt: null,
            source: 'environment',
        };
        const stored = this.readStore();
        if (!stored) return env;
        const fromStore: TokenPair = {
            accessToken: stored.accessToken,
            refreshToken: stored.refreshToken,
            expiresAt: stored.expiresAt,
            refreshedAt: stored.refreshedAt,
            source: 'store',
        };
        if (env.accessToken && stored.envFingerprint && stored.envFingerprint !== this.fingerprint(env.accessToken)) {
            this.logger.warn(
                `ACCESS_TOKEN in the environment was changed after ${this.storeLabel} was written: trying the ` +
                    'environment values first. The store is replaced when they are renewed.',
            );
            this.setAside = fromStore;
            return env;
        }
        return fromStore;
    }

    /** `quiet`: a store that cannot be read is not reported (the caller only compares tokens) */
    private readStore(quiet = false): StoreFile | null {
        const file = this.storeFile;
        let text: string;
        try {
            text = fs.readFileSync(file, 'utf8');
        } catch (e) {
            const code = (e as NodeJS.ErrnoException).code;
            if (code !== 'ENOENT' && !quiet)
                this.logger.error(
                    `Could not read ${this.storeLabel} (${code ?? 'error'}): using the environment token`,
                );
            return null;
        }
        try {
            const raw = JSON.parse(text) as Record<string, unknown> | null;
            const accessToken = trimmed(raw?.accessToken);
            if (!accessToken) throw new Error('no access token in it');
            const date = (v: unknown) => (typeof v === 'string' && Number.isFinite(Date.parse(v)) ? v : null);
            // a store restored from a backup may have lost its mode: it holds live credentials
            try {
                if ((fs.statSync(file).mode & 0o077) !== 0) fs.chmodSync(file, 0o600);
            } catch {
                /* read-only volume: nothing to tighten */
            }
            return {
                accessToken,
                refreshToken: trimmed(raw?.refreshToken),
                expiresAt: date(raw?.expiresAt),
                refreshedAt: date(raw?.refreshedAt),
                envFingerprint: trimmed(raw?.envFingerprint) || undefined,
            };
        } catch {
            // the content is not echoed: it may hold a token
            if (!quiet) this.logger.error(`${this.storeLabel} is not a valid token store: using the environment token`);
            return null;
        }
    }

    /** a short hash: enough to tell "the same ACCESS_TOKEN as then" from "another one" */
    private fingerprint(accessToken: string): string {
        return createHash('sha256').update(accessToken).digest('hex').slice(0, 16);
    }

    /** throws when a file cannot be created next to the store (nothing is left behind) */
    private assertStoreWritable(): void | Promise<void> {
        if (this.identity?.ownTokens) {
            return this.identity.assertWritable().catch((e) => {
                throw new Error(
                    `${this.storeLabel} cannot be written (${errorMessage(e)}), so the refresh token was not spent`,
                    { cause: e },
                );
            });
        }
        const probe = `${this.storeFile}.probe`;
        try {
            fs.mkdirSync(path.dirname(probe), { recursive: true });
            fs.rmSync(probe, { force: true });
            fs.closeSync(fs.openSync(probe, 'wx', 0o600));
            fs.rmSync(probe, { force: true });
        } catch (e) {
            const code = (e as NodeJS.ErrnoException)?.code ?? 'error';
            throw new Error(
                `the token store ${this.storeLabel} is not writable (${code}), so the refresh token was not spent`,
                { cause: e },
            );
        }
    }

    /** temp file (0600, flushed) + rename: a crash leaves either the old store or the new one, never half */
    private persist(p: TokenPair): void | Promise<void> {
        // the tokens of an account saved in the app go back onto its record, sealed: never into the file
        if (this.identity?.ownTokens) return this.identity.savePair(p);
        const file = this.storeFile;
        const tmp = `${file}.tmp`;
        const envToken = trimmed(this.config.get('ACCESS_TOKEN'));
        const content: StoreFile = {
            accessToken: p.accessToken,
            refreshToken: p.refreshToken,
            expiresAt: p.expiresAt,
            refreshedAt: p.refreshedAt,
            envFingerprint: envToken ? this.fingerprint(envToken) : undefined,
        };
        fs.mkdirSync(path.dirname(file), { recursive: true });
        fs.rmSync(tmp, { force: true });
        try {
            const fd = fs.openSync(tmp, 'wx', 0o600);
            try {
                fs.writeFileSync(fd, `${JSON.stringify(content, null, 2)}\n`);
                fs.fsyncSync(fd);
            } finally {
                fs.closeSync(fd);
            }
            fs.chmodSync(tmp, 0o600);
            fs.renameSync(tmp, file);
        } catch (e) {
            fs.rmSync(tmp, { force: true });
            throw e;
        }
        try {
            // the rename itself must survive a power cut
            const dir = fs.openSync(path.dirname(file), 'r');
            try {
                fs.fsyncSync(dir);
            } finally {
                fs.closeSync(dir);
            }
        } catch {
            /* not every platform lets a directory be flushed */
        }
    }

    private saveAgain() {
        if (!this.unsaved) return;
        if (this.identity?.ownTokens) {
            const own = this.identity.ownPair();
            if (!own) return;
            void this.identity.savePair(own).then(
                () => this.saved(),
                () => this.notSaved('write failed'),
            );
            return;
        }
        if (!this.pair) return;
        try {
            void this.persist(this.pair);
            this.saved();
        } catch (e) {
            this.notSaved((e as NodeJS.ErrnoException)?.code ?? 'write failed');
        }
    }

    private saved() {
        this.unsaved = false;
        if (this.saveRetry) clearTimeout(this.saveRetry);
        this.logger.log(`cTrader access token saved to ${this.storeLabel}`);
    }

    private notSaved(code: string) {
        this.logger.error(`The renewed cTrader token is still not saved to ${this.storeLabel} (${code})`);
        this.saveAgainLater();
    }

    private saveAgainLater() {
        if (this.saveRetry) clearTimeout(this.saveRetry);
        this.saveRetry = setTimeout(() => this.saveAgain(), SAVE_RETRY_MS);
        this.saveRetry.unref();
    }

    /** removes every credential this service knows from a text that is about to be logged or sent */
    private scrub(text: string): string {
        const own = this.identity?.ownPair();
        const secrets = [
            own?.accessToken,
            own?.refreshToken,
            this.pair?.accessToken,
            this.pair?.refreshToken,
            this.setAside?.accessToken,
            this.setAside?.refreshToken,
            trimmed(this.config.get('ACCESS_TOKEN')),
            trimmed(this.config.get('REFRESH_TOKEN')),
            trimmed(this.config.get('APP_SECRET')),
            this.identity?.ownApplication?.()?.clientSecret,
        ];
        let out = text;
        for (const s of secrets) {
            if (!s || s.length < 4) continue;
            // as it is, and as it travels in a URL (both spellings of the encoding)
            const forms = new Set([s, encodeURIComponent(s), new URLSearchParams({ v: s }).toString().slice(2)]);
            for (const form of forms) out = out.split(form).join('[hidden]');
        }
        return out;
    }
}
