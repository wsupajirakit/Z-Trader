import { Injectable, Logger, OnModuleDestroy, OnModuleInit, Optional } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import WebSocket from 'ws';
import * as protobuf from 'protobufjs';
import * as path from 'path';
import { EventEmitter2 } from '@nestjs/event-emitter';
import { errorMessage, errorStack } from '../common/utils/errors';
import { HISTORY_MIN_INTERVAL_MS, HISTORY_REQUESTS, RequestLimiter, retryOnRateLimit } from './history-limiter';
import { demoContext } from '../common/demo/demo-context';
import { CtraderTokenService, isAccessTokenError } from './ctrader-token.service';
import { CtraderIdentityService } from './ctrader-identity.service';

/** broker answers above this size go to the debug log as a byte count, not as JSON */
const RAW_LOG_MAX_BYTES = 4096;

/** the only cTrader requests a demo-role request may send: market data and account reads */
const DEMO_READ_ONLY_REQUESTS: ReadonlySet<string> = new Set([
    'ProtoOATraderReq',
    'ProtoOAReconcileReq',
    'ProtoOASymbolsListReq',
    'ProtoOASymbolByIdReq',
    'ProtoOAGetTrendbarsReq',
    'ProtoOAGetTickDataReq',
    'ProtoOADealListReq',
    'ProtoOADealListByPositionIdReq',
    'ProtoOASubscribeSpotsReq',
    'ProtoOAUnsubscribeSpotsReq',
    'ProtoOASubscribeLiveTrendbarReq',
    'ProtoOAUnsubscribeLiveTrendbarReq',
]);

/**
 * A socket can stay "open" while nothing comes through it any more (a connection the network or the
 * broker dropped without telling us: no close, no error). The heartbeats we send then go nowhere
 * and every request waits for its timeout: the dashboard's chart and positions spin for ever and the
 * live prices go stale while the sign-in still says "connected". Spots, answers and the broker's own
 * heartbeats all arrive on a live socket, so this long without any message means it is dead: it is
 * dropped and the sign-in retried. Overridable: CTRADER_SILENCE_TIMEOUT_MS / CTRADER_HEARTBEAT_MS.
 */
const SILENCE_TIMEOUT_MS_DEFAULT = 90_000;
const HEARTBEAT_MS = 10_000; // ต้องต่ำกว่า idle timeout ~30s ของ cTrader ให้มีที่เหลือเฟือ
/**
 * Sign-in watchdog. 4 Nov 2026: the socket stayed open for 12 hours with the account never
 * authorized and nothing reconnected — 360 rounds (16% of the archive) ended as "cTrader not
 * authorized". Now the socket must open within HANDSHAKE_TIMEOUT and the account must be
 * authorized within AUTH_TIMEOUT of opening, or it is dropped and the sign-in retried with
 * backoff. Overridable for tests: CTRADER_HANDSHAKE_TIMEOUT_MS / CTRADER_AUTH_TIMEOUT_MS /
 * CTRADER_RECONNECT_BASE_MS.
 */
const HANDSHAKE_TIMEOUT_MS_DEFAULT = 20_000;
const AUTH_TIMEOUT_MS_DEFAULT = 30_000;
const RECONNECT_BASE_MS_DEFAULT = 5_000;
const RECONNECT_MAX_MS = 60_000;

/** which account this process signs in with and whether it is signed in: no secret in it */
export interface CtraderAccountStatus {
    /** 'environment' = the account the server's environment describes · 'app' = an account saved in the app */
    source: 'environment' | 'app';
    label: string;
    mode: string;
    accountId: number | null;
    authorized: boolean;
    /** why the service is not signing in (a switch waits for a restart, or the selection cannot be used); null = it signs in */
    held: string | null;
    /** what to do while it is held, in order; empty when it signs in */
    steps: string[];
}

export const ENVIRONMENT_ACCOUNT_LABEL = 'Server environment';

@Injectable()
export class CtraderService implements OnModuleInit, OnModuleDestroy {
    private readonly logger = new Logger(CtraderService.name);
    private ws!: WebSocket;
    private root!: protobuf.Root;
    private heartbeatInterval?: NodeJS.Timeout;
    private reconnectTimeout?: NodeJS.Timeout;
    private authWatch?: NodeJS.Timeout;
    private reconnectAttempts = 0;
    /** when the last message of any kind came in on the current socket */
    private lastRxAt = Date.now();
    private isConnected = false;
    private shuttingDown = false;
    private isAccountAuthorized = false;
    /** the access token the current session signed in with (see renewSessionIfTokenChanged) */
    private signedInWith: string | null = null;
    /** set = the service stays signed out and does not reconnect (see holdSignIn); null = it signs in */
    private held: string | null = null;
    /** what to do while it is held, in order (account-guidance.ts) */
    private heldSteps: string[] = [];
    /** spaces out historical-data requests (cTrader allows ~5/s per app) */
    private readonly historyLimiter = new RequestLimiter(HISTORY_MIN_INTERVAL_MS);

    private _activeAccountId!: number;
    private pendingRequests = new Map<
        string,
        { resolve: (data: any) => void; reject: (error: any) => void; timeout: NodeJS.Timeout }
    >();
    private clientMsgIdCounter = 0;

    public get activeAccountId(): number {
        return this._activeAccountId;
    }

    public get isAuthorized(): boolean {
        return this.isAccountAuthorized;
    }

    constructor(
        private configService: ConfigService,
        private eventEmitter: EventEmitter2,
        private readonly tokens: CtraderTokenService,
        /** absent (a service built by hand in a test) = the account of the environment, as before */
        @Optional() private readonly identity?: CtraderIdentityService,
    ) {}

    async onModuleInit() {
        await this.loadProtobuf();
        if (this.identity) {
            // which account to sign in with is read once, before the first connection
            await this.identity.ready();
            if (this.identity.blocked) {
                this.held = this.identity.blocked;
                this.heldSteps = this.identity.blockedSteps ?? [];
                return;
            }
        }
        this.connect();
    }

    /** DEMO or LIVE: the mode of the account this process signs in with */
    public get accountMode(): string {
        const saved = this.identity?.saved;
        return saved ? saved.mode : this.configService.get<string>('CTRADER_ACCOUNT_MODE', 'DEMO').toUpperCase();
    }

    /**
     * The key of what is kept per broker account across restarts (CtraderIdentityService.scope).
     * null = the account of the environment.
     */
    public get accountScope(): string | null {
        return this.identity?.scope ?? null;
    }

    /** why the service stays signed out; null = it signs in (or is signed in) */
    public get signInHeld(): string | null {
        return this.held;
    }

    /** which account, which mode, signed in or not: for the status the app shows */
    public accountStatus(): CtraderAccountStatus {
        const saved = this.identity?.saved ?? null;
        const env = this.identity?.environment();
        return {
            source: saved ? 'app' : 'environment',
            label: saved ? saved.label : ENVIRONMENT_ACCOUNT_LABEL,
            mode: this.accountMode,
            accountId: saved ? saved.accountId : (env?.accountId ?? null),
            authorized: this.isAccountAuthorized,
            held: this.held,
            steps: this.held === null ? [] : [...this.heldSteps],
        };
    }

    /**
     * Signs out and stays out: the socket is dropped and nothing reconnects until releaseSignIn()
     * or a restart. Used when another account was selected in the app: this process keeps the
     * state of the account it started with, so it must not touch the broker again as that account.
     */
    public holdSignIn(reason: string, steps: readonly string[] = []): void {
        this.held = reason;
        this.heldSteps = [...steps];
        if (this.reconnectTimeout) clearTimeout(this.reconnectTimeout);
        this.logger.warn(`Signed out of cTrader and staying out: ${reason}`);
        this.isAccountAuthorized = false;
        try {
            this.ws?.terminate();
        } catch {
            /* already closed */
        }
    }

    /** undoes holdSignIn(): signs in again as the account this process started with */
    public releaseSignIn(): void {
        if (this.held === null || this.shuttingDown) return;
        // an account that cannot be used at all stays held: only a restart reads the selection again
        if (this.identity?.blocked) return;
        this.held = null;
        this.heldSteps = [];
        this.reconnectAttempts = 0;
        this.logger.log('Signing in to cTrader again');
        // a socket still closing reconnects from its close handler
        if (!this.isConnected && (!this.ws || this.ws.readyState === WebSocket.CLOSED)) this.connect();
    }

    /**
     * Where a test of an account of `mode` connects: the cTrader endpoint of that mode and no
     * other. A test run alone may point it at a local stub (CTRADER_HOST), and must: null = nowhere.
     */
    public endpointFor(mode: string): { host: string; port: number; scheme: 'ws' | 'wss'; local: boolean } | null {
        const test = this.configService.get<string>('NODE_ENV') === 'test';
        const override = this.configService.get<string>('CTRADER_HOST');
        if (test && !override) return null;
        const host = test ? override! : mode === 'LIVE' ? 'live.ctraderapi.com' : 'demo.ctraderapi.com';
        const local = host === '127.0.0.1' || host === 'localhost';
        return {
            host,
            port: this.configService.get<number>('CTRADER_PORT', 5035),
            scheme: local ? 'ws' : 'wss',
            local,
        };
    }

    /**
     * Where this process connects. The account of the environment: as before (CTRADER_HOST only
     * overrides the endpoint; tests point it at a closed local port). An account saved in the app
     * goes to the endpoint of its own mode and to no other: nothing typed in the app can send the
     * credentials elsewhere. A test run alone may point it at a local stub, and must: without
     * CTRADER_HOST a saved account does not connect under NODE_ENV=test.
     */
    public endpoint(): { mode: string; host: string; port: number; scheme: 'ws' | 'wss' } | null {
        const saved = this.identity?.saved ?? null;
        const mode = this.accountMode;
        const override = this.configService.get<string>('CTRADER_HOST');
        const byMode = mode === 'LIVE' ? 'live.ctraderapi.com' : 'demo.ctraderapi.com';
        let host: string;
        if (!saved) host = override || byMode;
        else if (this.configService.get<string>('NODE_ENV') === 'test') {
            if (!override) return null;
            host = override;
        } else host = byMode;
        const port = this.configService.get<number>('CTRADER_PORT', 5035);
        // a local stub (tests) speaks plain ws; the real endpoints are always TLS
        const scheme = host === '127.0.0.1' || host === 'localhost' ? 'ws' : 'wss';
        return { mode, host, port, scheme };
    }

    private async loadProtobuf() {
        this.root = new protobuf.Root();
        const protoDir = path.join(process.cwd(), 'proto');
        await this.root.load(path.join(protoDir, 'OpenApiCommonMessages.proto'), { keepCase: true });
        await this.root.load(path.join(protoDir, 'OpenApiCommonModelMessages.proto'), { keepCase: true });
        await this.root.load(path.join(protoDir, 'OpenApiMessages.proto'), { keepCase: true });
        this.logger.log('Protobuf files loaded');
    }

    private connect() {
        if (this.shuttingDown || this.held !== null) return;
        const to = this.endpoint();
        if (!to) {
            this.held = 'a test run must set CTRADER_HOST before an account saved in the app may connect';
            this.logger.error(`Not signing in to cTrader: ${this.held}`);
            return;
        }
        const { mode, host, port, scheme } = to;

        this.logger.log(`[MODE: ${mode}] Connecting to cTrader at ${scheme}://${host}:${port}`);
        this.ws = new WebSocket(`${scheme}://${host}:${port}`, {
            handshakeTimeout: this.msSetting('CTRADER_HANDSHAKE_TIMEOUT_MS', HANDSHAKE_TIMEOUT_MS_DEFAULT),
        });

        this.ws.on('open', () => {
            this.isConnected = true;
            this.lastRxAt = Date.now();
            this.logger.log('WebSocket Connected to cTrader');
            this.startHeartbeat();
            this.startAuthWatch();
            this.authenticate();
        });

        this.ws.on('message', (data: Buffer) => {
            this.lastRxAt = Date.now();
            this.handleMessage(data);
        });

        this.ws.on('close', () => {
            this.isConnected = false;
            // ต้องล้างสถานะ authorized ด้วย — ไม่งั้น guard ทั้งระบบยังคิดว่าต่ออยู่
            // แล้วเดินหน้าส่งคำขอที่หายไปเงียบ ๆ (send() no-op) จนหมดเวลารอ
            this.isAccountAuthorized = false;
            // subscription ทั้งหมดตายไปกับ session เดิม — ล้างทะเบียนเพื่อให้แต่ละโมดูลสมัครใหม่ได้
            this.spotOwners.clear();
            this.logger.warn(
                this.held === null
                    ? 'WebSocket Disconnected. Reconnecting...'
                    : 'WebSocket Disconnected. Not reconnecting: signed out',
            );
            this.stopHeartbeat();
            this.stopAuthWatch();
            this.failPending('WebSocket disconnected while awaiting a response');
            this.scheduleReconnect();
        });

        this.ws.on('error', (error) => {
            this.logger.error('WebSocket Error', errorMessage(error));
        });
    }

    private authenticate() {
        // an account saved in the app may sign in under its own Open API application; every other
        // account, the environment's included, under APP_ID / APP_SECRET as before
        const own = this.identity?.ownApplication?.() ?? null;
        const payload = own
            ? { clientId: own.clientId, clientSecret: own.clientSecret }
            : {
                  clientId: this.configService.get('APP_ID'),
                  clientSecret: this.configService.get('APP_SECRET'),
              };
        try {
            this.send('ProtoOAApplicationAuthReq', payload);
        } catch (e) {
            this.logger.error(`Failed to send app auth: ${errorMessage(e)}`);
        }
    }

    private authorizeAccount() {
        // an account saved in the app carries its own mode and id; otherwise the environment, as before
        const saved = this.identity?.saved ?? null;
        const mode = saved ? saved.mode : this.configService.get<string>('CTRADER_ACCOUNT_MODE', 'DEMO');
        const accountIdKey = mode === 'LIVE' ? 'LIVE_ACCOUNT_ID' : 'DEMO_ACCOUNT_ID';
        const accountId = saved ? saved.accountId : Number(this.configService.get(accountIdKey));
        // the token service is the one source: the store file once the token has been renewed, else
        // ACCESS_TOKEN; for a saved account with its own tokens, the pair kept on its record
        const accessToken = this.tokens.accessToken;

        if (!accountId || !accessToken) {
            this.logger.error(
                `Missing configuration for ${mode} account: ID=${accountId}, Token=${accessToken ? '***' : 'Missing'}`,
            );
            return;
        }

        this._activeAccountId = accountId;
        this.signedInWith = accessToken;
        this.logger.log(`Sending authorization request for ${mode} account: ${accountId}`);

        const payload = {
            ctidTraderAccountId: accountId,
            accessToken: accessToken,
        };
        try {
            this.send('ProtoOAAccountAuthReq', payload);
        } catch (e) {
            this.logger.error(`Failed to send account auth: ${errorMessage(e)}`);
        }
    }

    private handleMessage(data: Buffer) {
        try {
            const ProtoMessage = this.root.lookupType('ProtoMessage');
            const message = ProtoMessage.decode(data) as any;
            const payloadType = message.payloadType;
            const clientMsgId = message.clientMsgId;

            // Log raw incoming data (except heartbeats and frequent spot events). A big answer (a page
            // of history is over 1 MB as JSON, the symbol list 65 kB) is logged by size only: a history
            // download used to write gigabytes into the log.
            const payloadBytes = (message.payload as { length?: number } | undefined)?.length ?? 0;
            if (payloadBytes > RAW_LOG_MAX_BYTES) {
                this.logger.debug(
                    `[RAW_RECV] ${this.getNameByPayloadType(payloadType) ?? 'Unknown Type'} (${payloadType}): ${payloadBytes} bytes, not logged`,
                );
            } else if (payloadType !== 51 && payloadType !== 2131 && payloadType !== 2125) {
                try {
                    const typeName = this.getNameByPayloadType(payloadType);
                    if (typeName) {
                        const type = this.root.lookupType(typeName);
                        const decoded = type.decode(message.payload);
                        this.logger.debug(`[RAW_RECV] ${typeName} (${payloadType}): ${JSON.stringify(decoded)}`);
                    } else {
                        this.logger.debug(`[RAW_RECV] Unknown Type (${payloadType})`);
                    }
                } catch (e) {
                    this.logger.debug(`[RAW_RECV] Failed to decode (${payloadType})`);
                }
            }

            // Resolve pending requests if clientMsgId matches
            if (clientMsgId && this.pendingRequests.has(clientMsgId)) {
                const pending = this.pendingRequests.get(clientMsgId);
                if (pending) {
                    clearTimeout(pending.timeout);
                    this.pendingRequests.delete(clientMsgId);

                    // 2142 = error response · 2132 = the broker refused a trading request (amend, cancel,
                    // close). Both reject: a refused amend must never read as "stop moved".
                    if (payloadType === 2142 || payloadType === 2132) {
                        const name = payloadType === 2142 ? 'ProtoOAErrorRes' : 'ProtoOAOrderErrorEvent';
                        try {
                            pending.reject(this.root.lookupType(name).decode(message.payload));
                        } catch (e) {
                            const partial = (e as { instance?: unknown } | null)?.instance;
                            pending.reject(partial ?? new Error(`${name}: ${errorMessage(e)}`));
                        }
                        return;
                    }

                    // Attempt to decode the payload based on type
                    const typeName = this.getNameByPayloadType(payloadType);
                    if (typeName) {
                        try {
                            const type = this.root.lookupType(typeName);
                            const decoded = type.decode(message.payload);
                            pending.resolve(decoded);
                        } catch (e) {
                            // a response missing a field the .proto marks required: protobufjs throws a
                            // ProtocolError that still carries everything it decoded, which beats raw bytes
                            const partial = (e as { instance?: unknown } | null)?.instance;
                            if (e instanceof protobuf.util.ProtocolError && partial) {
                                this.logger.debug(`${typeName}: ${errorMessage(e)} — using the fields decoded so far`);
                                pending.resolve(partial);
                            } else {
                                this.logger.error(`Failed to decode response of type ${typeName}`, errorStack(e));
                                pending.resolve(message.payload);
                            }
                        }
                    } else {
                        pending.resolve(message.payload);
                    }
                    return;
                }
            }

            // 51 = ProtoHeartbeatEvent
            if (payloadType === 51) {
                // Heartbeat received
                // this.logger.debug('[DEBUG] Heartbeat received from server');
                return;
            }

            // 2142 = ProtoOAErrorRes answering no request of ours: during sign-in that is the sign-in
            // itself failing (bad client id/secret, expired or revoked access token). It used to be
            // dropped on the floor — socket open, account never authorized, every round for hours
            // "cTrader not authorized". Now it is logged and the socket is dropped so the reconnect
            // retries the sign-in with backoff. An access token that is no longer accepted is renewed
            // first (the token service allows one attempt in ten minutes), so that the reconnect signs
            // in with the new one: an expired token used to fail once a minute until somebody
            // exchanged the refresh token by hand.
            if (payloadType === 2142) {
                const error = this.root.lookupType('ProtoOAErrorRes').decode(message.payload) as any;
                this.logger.error(`cTrader error ${error.errorCode ?? '?'}: ${error.description ?? ''}`);
                if (!this.isAccountAuthorized) {
                    const why = `sign-in failed (${error.errorCode ?? '?'})`;
                    if (isAccessTokenError(error.errorCode)) this.renewTokenThenDrop(why);
                    else this.dropSocket(why);
                }
                return;
            }
            // 2147 token invalidated · 2148 client disconnect · 2164 account disconnect: the session is gone
            if (payloadType === 2147 || payloadType === 2148 || payloadType === 2164) {
                this.dropSocket(`cTrader ended the session (event ${payloadType})`);
                return;
            }

            // 2101 = ProtoOAApplicationAuthRes
            if (payloadType === 2101) {
                this.logger.log('Application authenticated. Authorizing account...');
                this.authorizeAccount();
            }

            // 2103 = ProtoOAAccountAuthRes
            if (payloadType === 2103) {
                this.isAccountAuthorized = true;
                this.stopAuthWatch();
                this.reconnectAttempts = 0;
                this.logger.log(`Account ${this._activeAccountId} authorized successfully`);
            }
            // 2131 = ProtoOASpotEvent
            if (payloadType === 2131) {
                const type = this.root.lookupType('ProtoOASpotEvent');
                const decoded = type.decode(message.payload);
                this.eventEmitter.emit('ctrader.spot', decoded);
                return;
            }

            // 2135 = ProtoOATrendbarEvent
            if (payloadType === 2135) {
                const type = this.root.lookupType('ProtoOATrendbarEvent');
                const decoded = type.decode(message.payload);
                this.eventEmitter.emit('ctrader.trendbar', decoded);
                return;
            }

            // 2132 = ProtoOAOrderErrorEvent answering no pending request: a new order (sent without
            // waiting for an answer) was refused. It used to fall through here unseen, so the order
            // record stayed PROCESSING and nobody was told.
            if (payloadType === 2132) {
                let decoded: any;
                try {
                    decoded = this.root.lookupType('ProtoOAOrderErrorEvent').decode(message.payload);
                } catch (e) {
                    // a missing required field still leaves everything that was decoded
                    decoded = (e as { instance?: unknown } | null)?.instance ?? {};
                }
                if (clientMsgId) decoded.clientMsgId = clientMsgId;
                this.logger.error(
                    `cTrader refused a trading request: ${decoded.errorCode ?? '?'} ${decoded.description ?? ''}`.trim(),
                );
                this.eventEmitter.emit('ctrader.order_error', decoded);
                return;
            }

            // 2126 = ProtoOAExecutionEvent
            if (payloadType === 2126) {
                const type = this.root.lookupType('ProtoOAExecutionEvent');
                const decoded: any = type.decode(message.payload);
                // Attach the clientMsgId so we can correlate it to our UUID
                if (clientMsgId) {
                    decoded.clientMsgId = clientMsgId;
                }
                this.eventEmitter.emit('ctrader.execution', decoded);
                return;
            }
        } catch (e) {
            this.logger.error('Failed to decode message', errorStack(e));
        }
    }

    /** socket ยังต่ออยู่ไหม — ใช้เช็คว่าต้องสมัครรับราคาใหม่หลัง reconnect หรือเปล่า */
    public get connected(): boolean {
        return this.isConnected;
    }

    /**
     * ใครสมัครรับราคาของ symbol ไหนอยู่บ้าง
     *
     * spot subscription ของ cTrader เป็นระดับ session ของบัญชี ไม่ได้แยกต่อผู้เรียก —
     * ถ้าโมดูลหนึ่ง unsubscribe อีกโมดูลที่ใช้ symbol เดียวกันจะขาดฟีดไปด้วย
     * (เจอจริง: สลับตราสารในบอททอง แล้ว klines gateway ตายถาวรจนต้องรีสตาร์ท)
     * จึงนับผู้ใช้งานไว้ แล้วยกเลิกจริงเฉพาะตอนไม่มีใครใช้แล้ว
     */
    private spotOwners = new Map<number, Set<string>>();

    /** symbol นี้มีคนอื่นนอกจาก owner ใช้อยู่ไหม */
    public isSpotSharedWith(symbolId: number, owner = ''): boolean {
        const set = this.spotOwners.get(symbolId);
        if (!set) return false;
        return [...set].some((o) => o !== owner);
    }

    public async subscribeSpots(symbolId: number, owner = 'unknown') {
        if (!this.isAuthorized) {
            throw new Error('Account not authorized');
        }
        const set = this.spotOwners.get(symbolId) ?? new Set<string>();
        set.add(owner);
        this.spotOwners.set(symbolId, set);
        this.logger.log(`Subscribing to spots for Symbol ID: ${symbolId} (owner: ${owner})`);
        return this.request<any>('ProtoOASubscribeSpotsReq', {
            ctidTraderAccountId: this._activeAccountId,
            symbolId: [symbolId],
            subscribeToSpotTimestamp: true,
        });
    }

    /**
     * ยกเลิกก่อนสมัครใหม่ — ไม่งั้น server ตอบ ALREADY_SUBSCRIBED แล้วราคาก็ยังค้างเหมือนเดิม
     * @param force ยกเลิกจริงแม้ยังมีผู้ใช้งานอื่น (ใช้ตอน re-subscribe ของเจ้าของเดียวกัน)
     */
    public async unsubscribeSpots(symbolId: number, owner = 'unknown', force = false) {
        if (!this.isAuthorized) {
            throw new Error('Account not authorized');
        }
        const set = this.spotOwners.get(symbolId);
        set?.delete(owner);
        if (!force && set && set.size > 0) {
            this.logger.log(`Skipping unsubscribe ${symbolId} — still in use by: ${[...set].join(', ')}`);
            return null;
        }
        this.spotOwners.delete(symbolId);
        this.logger.log(`Unsubscribing spots for Symbol ID: ${symbolId}`);
        return this.request<any>('ProtoOAUnsubscribeSpotsReq', {
            ctidTraderAccountId: this._activeAccountId,
            symbolId: [symbolId],
        });
    }

    public async subscribeLiveTrendbar(symbolId: number, period: number = 1) {
        if (!this.isAuthorized) {
            throw new Error('Account not authorized');
        }
        this.logger.log(`Subscribing to live Trendbars (M${period}) for Symbol ID: ${symbolId}`);
        return this.request<any>('ProtoOASubscribeLiveTrendbarReq', {
            ctidTraderAccountId: this._activeAccountId,
            symbolId,
            period: period,
        });
    }

    public async getPositions() {
        if (!this.isAccountAuthorized) return { position: [] };
        return this.request<any>('ProtoOAReconcileReq', {
            ctidTraderAccountId: this._activeAccountId,
            returnOpenPositions: true,
        });
    }

    public async amendPositionSLTP(positionId: number, stopLoss?: number, takeProfit?: number) {
        if (!this.isAccountAuthorized) throw new Error('Account not authorized');
        const res = await this.request<any>('ProtoOAAmendPositionSLTPReq', {
            ctidTraderAccountId: this._activeAccountId,
            positionId: positionId,
            stopLoss: stopLoss,
            takeProfit: takeProfit,
        });
        return this.executed(`amend of position ${positionId}`, res);
    }

    /**
     * The execution event answering a trading request can itself be a refusal (ORDER_REJECTED,
     * ORDER_CANCEL_REJECTED, or an errorCode): that is a failure, never "done".
     */
    private executed<T>(what: string, res: T): T {
        const r = res as { executionType?: unknown; errorCode?: unknown } | null | undefined;
        const type = r?.executionType;
        const rejected = type === 7 || type === 8 || type === 'ORDER_REJECTED' || type === 'ORDER_CANCEL_REJECTED';
        if (r?.errorCode || rejected) {
            const why = typeof r?.errorCode === 'string' && r.errorCode ? r.errorCode : 'rejected';
            throw new Error(`${what} refused by the broker: ${why}`);
        }
        return res;
    }

    public async getSymbolById(symbolId: number) {
        if (!this.isAccountAuthorized) throw new Error('Account not authorized');
        return this.request<any>('ProtoOASymbolByIdReq', {
            ctidTraderAccountId: this._activeAccountId,
            symbolId: [symbolId],
        });
    }

    public async getDealsByPositionId(positionId: number) {
        if (!this.isAccountAuthorized) throw new Error('Account not authorized');
        return this.request<any>('ProtoOADealListByPositionIdReq', {
            ctidTraderAccountId: this._activeAccountId,
            positionId,
        });
    }

    /** deal list ฝั่ง server ช้ากว่า request อื่นชัดเจน — default 20s (ไม่ใช่ 10s) */
    public async getDealList(fromTimestamp: number, toTimestamp: number, timeoutMs = 20_000) {
        if (!this.isAccountAuthorized) throw new Error('Account not authorized');
        return this.request<any>(
            'ProtoOADealListReq',
            {
                ctidTraderAccountId: this._activeAccountId,
                fromTimestamp,
                toTimestamp,
            },
            timeoutMs,
        );
    }

    public async cancelOrder(orderId: number) {
        if (!this.isAccountAuthorized) throw new Error('Account not authorized');
        const res = await this.request<any>('ProtoOACancelOrderReq', {
            ctidTraderAccountId: this._activeAccountId,
            orderId: orderId,
        });
        return this.executed(`cancel of order ${orderId}`, res);
    }

    /** close the whole position at market (volume in 0.01 units, as cTrader reports it) */
    public async closePosition(positionId: number, volume: number) {
        if (!this.isAccountAuthorized) throw new Error('Account not authorized');
        const res = await this.request<any>('ProtoOAClosePositionReq', {
            ctidTraderAccountId: this._activeAccountId,
            positionId,
            volume,
        });
        return this.executed(`close of position ${positionId}`, res);
    }

    /**
     * Close the listed open positions at market, whole volume, and leave every other position and
     * order alone. An id that is not open is reported in `failed`, never thrown, so one bad id does
     * not stop the rest.
     */
    public async closePositions(ids: number[]): Promise<{ closed: number[]; failed: string[] }> {
        if (!this.isAccountAuthorized) throw new Error('Account not authorized');
        const toNum = (v: unknown) =>
            typeof v === 'number' ? v : Number((v as { toString(): string } | null)?.toString?.() ?? 0);
        const res = await this.getPositions();
        const open = new Map<number, number>();
        for (const p of (res?.position ?? []) as any[]) open.set(toNum(p.positionId), toNum(p.tradeData?.volume));
        const closed: number[] = [];
        const failed: string[] = [];
        for (const id of ids) {
            const volume = open.get(id);
            if (!volume) {
                failed.push(`position ${id}: not open on this account`);
                continue;
            }
            try {
                await this.closePosition(id, volume);
                closed.push(id);
            } catch (e) {
                failed.push(`position ${id}: ${errorMessage(e)}`);
            }
        }
        this.logger.warn(`closePositions: closed ${closed.length} of ${ids.length}, ${failed.length} failed`);
        return { closed, failed };
    }

    /**
     * Flatten the account: close every open position at market and cancel every pending limit/stop
     * order (closing SL/TP orders go with their positions). Each failure is reported, never thrown,
     * so one refusal does not leave the rest open.
     */
    public async closeAll(): Promise<{ closed: number[]; cancelled: number[]; failed: string[] }> {
        if (!this.isAccountAuthorized) throw new Error('Account not authorized');
        const toNum = (v: unknown) =>
            typeof v === 'number' ? v : Number((v as { toString(): string } | null)?.toString?.() ?? 0);
        const res = await this.getPositions();
        const closed: number[] = [];
        const cancelled: number[] = [];
        const failed: string[] = [];
        for (const o of (res?.order ?? []) as any[]) {
            if (o.closingOrder) continue;
            const id = toNum(o.orderId);
            try {
                await this.cancelOrder(id);
                cancelled.push(id);
            } catch (e) {
                failed.push(`order ${id}: ${errorMessage(e)}`);
            }
        }
        for (const p of (res?.position ?? []) as any[]) {
            const id = toNum(p.positionId);
            try {
                await this.closePosition(id, toNum(p.tradeData?.volume));
                closed.push(id);
            } catch (e) {
                failed.push(`position ${id}: ${errorMessage(e)}`);
            }
        }
        this.logger.warn(
            `closeAll: closed ${closed.length} positions, cancelled ${cancelled.length} orders, ${failed.length} failed`,
        );
        return { closed, cancelled, failed };
    }

    /**
     * Sends a request and waits for its answer. Historical-data requests (deal lists, trendbars) are
     * spaced by a shared limiter and retried with backoff if cTrader still answers "rate limited",
     * so callers never see a rate-limit error unless it persists.
     */
    public async request<T>(payloadTypeName: string, payload: any, timeoutMs: number = 10000): Promise<T> {
        if (!HISTORY_REQUESTS.has(payloadTypeName)) return this.sendAndWait<T>(payloadTypeName, payload, timeoutMs);
        return retryOnRateLimit(
            () => this.historyLimiter.schedule(() => this.sendAndWait<T>(payloadTypeName, payload, timeoutMs)),
            {
                onRetry: (attempt, delay) =>
                    this.logger.warn(`${payloadTypeName} rate limited — retry ${attempt} in ${delay} ms`),
            },
        );
    }

    private sendAndWait<T>(payloadTypeName: string, payload: any, timeoutMs: number): Promise<T> {
        return new Promise((resolve, reject) => {
            const clientMsgId = `req_${++this.clientMsgIdCounter}`;
            const timeout = setTimeout(() => {
                this.pendingRequests.delete(clientMsgId);
                reject(new Error(`Request ${payloadTypeName} timed out (${clientMsgId})`));
            }, timeoutMs);

            this.pendingRequests.set(clientMsgId, { resolve, reject, timeout });
            try {
                this.send(payloadTypeName, payload, clientMsgId);
            } catch (e) {
                clearTimeout(timeout);
                this.pendingRequests.delete(clientMsgId);
                reject(e instanceof Error ? e : new Error(errorMessage(e)));
            }
        });
    }

    public send(payloadTypeName: string, payload: any, clientMsgId?: string) {
        // demo role: nothing but reads may reach the broker (orders, amendments, cancels, closes refused)
        if (demoContext.active && !DEMO_READ_ONLY_REQUESTS.has(payloadTypeName)) {
            demoContext.assertNotDemo(`cTrader ${payloadTypeName}`);
        }
        if (!this.isConnected) {
            // เดิม log แล้ว return เฉย ๆ = คำขอหายไปเงียบ ๆ ผู้เรียกรอจนหมดเวลาแล้วนึกว่า
            // "server ช้า" ทั้งที่จริงคือไม่ได้ส่งออกไปเลย (26 ส.ค.: 93 ครั้งใน 1 วัน)
            // โยน error ให้ request() reject ทันที จะได้เห็นสาเหตุจริง
            throw new Error('cTrader is not connected — cannot send request');
        }

        try {
            const type = this.root.lookupType(payloadTypeName);
            const payloadBuffer = type.encode(type.create(payload)).finish();

            const ProtoMessage = this.root.lookupType('ProtoMessage');
            const payloadType = this.getPayloadTypeByName(payloadTypeName);

            const message = ProtoMessage.create({
                payloadType: payloadType,
                payload: payloadBuffer,
                clientMsgId: clientMsgId,
            });

            const buffer = ProtoMessage.encode(message).finish();
            this.ws.send(buffer);
        } catch (e) {
            this.logger.error(`Error sending ${payloadTypeName}`, errorStack(e));
        }
    }

    private getNameByPayloadType(payloadType: number): string | undefined {
        const mapping = this.getMapping();
        return Object.keys(mapping).find((key) => mapping[key] === payloadType);
    }

    private getPayloadTypeByName(name: string): number {
        const mapping = this.getMapping();
        return mapping[name];
    }

    private getMapping(): Record<string, number> {
        return {
            ProtoOAApplicationAuthReq: 2100,
            ProtoOAApplicationAuthRes: 2101,
            ProtoOAAccountAuthReq: 2102,
            ProtoOAAccountAuthRes: 2103,
            ProtoOATraderReq: 2121,
            ProtoOATraderRes: 2122,
            ProtoOASymbolsListReq: 2114,
            ProtoOASymbolsListRes: 2115,
            ProtoOASymbolByIdReq: 2116,
            ProtoOASymbolByIdRes: 2117,
            ProtoOANewOrderReq: 2106, // Standard NewOrderReq is 2106
            ProtoOASubscribeSpotsReq: 2127,
            ProtoOASubscribeSpotsRes: 2128,
            ProtoOAUnsubscribeSpotsReq: 2129,
            ProtoOAUnsubscribeSpotsRes: 2130,
            ProtoOASpotEvent: 2131,
            ProtoOASubscribeLiveTrendbarReq: 2135,
            ProtoOASubscribeLiveTrendbarRes: 2165,
            ProtoOAUnsubscribeLiveTrendbarReq: 2136,
            ProtoOAUnsubscribeLiveTrendbarRes: 2166,
            ProtoOAGetTrendbarsReq: 2137,
            ProtoOAGetTrendbarsRes: 2138,
            ProtoOAErrorRes: 2142,
            ProtoOAReconcileReq: 2124,
            ProtoOAReconcileRes: 2125,
            // amend and cancel have no response message of their own: the broker answers with
            // ProtoOAExecutionEvent (2126), or ProtoOAOrderErrorEvent (2132) when it refuses
            ProtoOAAmendPositionSLTPReq: 2110,
            ProtoOAExecutionEvent: 2126,
            ProtoOAOrderErrorEvent: 2132,
            ProtoOADealListByPositionIdReq: 2179,
            ProtoOADealListByPositionIdRes: 2180,
            ProtoOACancelOrderReq: 2108,
            ProtoOAClosePositionReq: 2111,
            ProtoOADealListReq: 2133,
            ProtoOADealListRes: 2134,
            ProtoHeartbeatEvent: 51,
        };
    }

    /**
     * cTrader ตัดการเชื่อมต่อที่เงียบเกิน ~30 วินาที
     * เดิมตั้ง 25s = เฉียดเพดาน เจอ network jitter นิดเดียวก็หลุด
     * (26 ส.ค.: หลุด 43 ครั้งใน 1 วัน ทำให้ deal list timeout ทุกครั้งที่เรียก)
     */
    private startHeartbeat() {
        this.stopHeartbeat();
        const silenceMs = this.msSetting('CTRADER_SILENCE_TIMEOUT_MS', SILENCE_TIMEOUT_MS_DEFAULT);
        this.heartbeatInterval = setInterval(
            () => {
                if (!this.isConnected) return;
                if (this.renewSessionIfTokenChanged()) return;
                const quiet = Date.now() - this.lastRxAt;
                if (quiet > silenceMs) {
                    this.reconnectAttempts = 0;
                    this.dropSocket(`nothing came in from cTrader for ${Math.round(quiet / 1000)} s`);
                    return;
                }
                try {
                    this.send('ProtoHeartbeatEvent', {});
                } catch {
                    /* หลุดพอดี — on('close') จัดการต่อ */
                }
            },
            this.msSetting('CTRADER_HEARTBEAT_MS', HEARTBEAT_MS),
        );
    }

    private stopHeartbeat() {
        if (this.heartbeatInterval) clearInterval(this.heartbeatInterval);
    }

    /** ตัดจบคำขอที่ค้างอยู่ทั้งหมด — ดีกว่าปล่อยให้ผู้เรียกรอจนครบ timeout แล้วเข้าใจผิดว่า server ช้า */
    private failPending(reason: string) {
        if (!this.pendingRequests.size) return;
        this.logger.warn(`Cancelling ${this.pendingRequests.size} pending request(s): ${reason}`);
        for (const [, p] of this.pendingRequests) {
            clearTimeout(p.timeout);
            p.reject(new Error(reason));
        }
        this.pendingRequests.clear();
    }

    private scheduleReconnect() {
        if (this.reconnectTimeout) clearTimeout(this.reconnectTimeout);
        if (this.shuttingDown || this.held !== null) return;
        // 5 s, 10 s, 20 s … 60 s between attempts while the sign-in keeps failing; a successful
        // account authorization resets the ladder
        const base = this.msSetting('CTRADER_RECONNECT_BASE_MS', RECONNECT_BASE_MS_DEFAULT);
        const delay = Math.min(base * 2 ** Math.min(this.reconnectAttempts, 6), RECONNECT_MAX_MS);
        this.reconnectAttempts++;
        this.logger.warn(
            `reconnecting to cTrader in ${Math.round(delay / 100) / 10} s (attempt ${this.reconnectAttempts})`,
        );
        this.reconnectTimeout = setTimeout(() => this.connect(), delay);
    }

    private msSetting(key: string, dflt: number): number {
        const v = Number(this.configService.get<string>(key));
        return Number.isFinite(v) && v > 0 ? v : dflt;
    }

    /**
     * The sign-in was rejected for the access token: ask for a new one, then drop this socket so the
     * reconnect signs in again (at once when the token was renewed, with the usual backoff when not).
     * The socket is only dropped if it is still the one whose sign-in failed.
     */
    private renewTokenThenDrop(why: string) {
        const ws = this.ws;
        const rejected = this.signedInWith ?? '';
        void Promise.resolve()
            .then(() => this.tokens.renewAfterRejectedSignIn(rejected))
            .then(
                (renewed) => {
                    if (renewed) this.reconnectAttempts = 0;
                },
                (e) => this.logger.error(`access token renewal failed: ${errorMessage(e)}`),
            )
            .finally(() => {
                if (this.ws === ws && !this.isAccountAuthorized) this.dropSocket(why);
            });
    }

    /**
     * A session keeps the access token it signed in with. When the token service has renewed the
     * token since (five days before its expiry), the session is dropped and signed in again with the
     * new one, instead of waiting for the broker to end it. Checked on every heartbeat tick.
     */
    private renewSessionIfTokenChanged(): boolean {
        if (!this.isAccountAuthorized || this.signedInWith === null) return false;
        if (this.signedInWith === this.tokens.accessToken) return false;
        this.reconnectAttempts = 0;
        this.dropSocket('the access token was renewed');
        return true;
    }

    /** drops the socket; its close handler reconnects with backoff */
    private dropSocket(why: string) {
        this.logger.warn(`${why} — dropping the cTrader socket to retry`);
        this.isAccountAuthorized = false;
        try {
            this.ws?.terminate();
        } catch {
            /* already closed */
        }
    }

    private startAuthWatch() {
        this.stopAuthWatch();
        const ms = this.msSetting('CTRADER_AUTH_TIMEOUT_MS', AUTH_TIMEOUT_MS_DEFAULT);
        this.authWatch = setTimeout(() => {
            if (!this.isAccountAuthorized)
                this.dropSocket(`account not authorized ${Math.round(ms / 1000)} s after connecting`);
        }, ms);
    }

    private stopAuthWatch() {
        if (this.authWatch) clearTimeout(this.authWatch);
        this.authWatch = undefined;
    }

    /** the socket's close handler would otherwise schedule a reconnect after shutdown */
    onModuleDestroy() {
        this.shuttingDown = true;
        this.stopHeartbeat();
        this.stopAuthWatch();
        if (this.reconnectTimeout) clearTimeout(this.reconnectTimeout);
        this.failPending('service shutting down');
        if (this.ws) this.ws.close();
    }
}
