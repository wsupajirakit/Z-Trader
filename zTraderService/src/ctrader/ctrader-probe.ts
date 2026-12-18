import * as path from 'path';
import * as protobuf from 'protobufjs';
import WebSocket from 'ws';

/**
 * "Test connection": signs in to cTrader on a socket of its own, reads, and closes.
 *
 * It never uses the socket of the running service, so the bot's session is not touched. It sends
 * five kinds of request and no other: the application sign-in, the list of accounts a token grants,
 * the account sign-in, the trader details and the list of assets (for the name of the currency).
 * It never places, amends or cancels an order, never subscribes to anything, and never renews a
 * token: a renewal replaces both tokens at the broker and would break the pair that is stored. An
 * expired token is reported as expired, for the owner to renew.
 *
 * The steps run one after the other, each timed, and stop at the first failure:
 *   connect      the socket to the endpoint of the account's mode
 *   application  the application sign-in (client id and secret)
 *   token        the accounts the access token grants: is this account among them, and is it
 *                live or demo as its record says
 *   account      the account sign-in
 *   trader       balance, currency, leverage, broker, live or demo
 *
 * What comes back holds no token, no secret, no account id of another account and no raw payload.
 */
export type ProbeStepName = 'connect' | 'application' | 'token' | 'account' | 'trader';
export const PROBE_STEPS: readonly ProbeStepName[] = ['connect', 'application', 'token', 'account', 'trader'];

export interface ProbeStep {
    name: ProbeStepName;
    /** true = done · false = failed here · null = not run */
    ok: boolean | null;
    ms: number | null;
    /** what was found, in words */
    detail: string | null;
}

export interface ProbeTrader {
    balance: number | null;
    /** the name of the deposit asset, e.g. USD; null = the broker did not say */
    currency: string | null;
    /** 1:leverage, e.g. 500 */
    leverage: number | null;
    broker: string | null;
    live: boolean | null;
}

export interface ProbeFailure {
    /** ours (CONNECT_FAILED, TIMEOUT, ACCOUNT_NOT_GRANTED, WRONG_MODE, ...) or the broker's own error code */
    code: string;
    step: ProbeStepName;
    /** the broker's description of its error, shortened; null for our own codes */
    description: string | null;
    /** how many accounts the token grants, when that was read */
    granted?: number;
}

export interface ProbeResult {
    ok: boolean;
    steps: ProbeStep[];
    trader?: ProbeTrader;
    failure?: ProbeFailure;
}

export interface ProbeTarget {
    mode: 'DEMO' | 'LIVE';
    accountId: number;
    clientId: string;
    clientSecret: string;
    accessToken: string;
}

export interface ProbeOptions {
    host: string;
    port: number;
    scheme: 'ws' | 'wss';
    /** each step gives up after this long */
    stepTimeoutMs?: number;
    /** the whole test gives up after this long */
    totalTimeoutMs?: number;
    /**
     * Set = the account sign-in and the trader details are not asked for, with this as the reason
     * (the service is signed in to this very account: a second sign-in could end its session).
     */
    skipSession?: string | null;
    /** true = a local stub may be the endpoint (NODE_ENV=test) */
    allowLocal?: boolean;
}

/** the only hosts an application's credentials and a token may be sent to */
const PROBE_HOSTS: Record<'DEMO' | 'LIVE', string> = { DEMO: 'demo.ctraderapi.com', LIVE: 'live.ctraderapi.com' };
const LOCAL_HOSTS = new Set(['127.0.0.1', 'localhost']);

/** true when `host` is where an account of `mode` may be tested */
export function probeHostAllowed(host: string, mode: 'DEMO' | 'LIVE', allowLocal = false): boolean {
    return host === PROBE_HOSTS[mode] || (allowLocal && LOCAL_HOSTS.has(host));
}

export const probeHostFor = (mode: 'DEMO' | 'LIVE'): string => PROBE_HOSTS[mode];

const STEP_TIMEOUT_MS = 10_000;
const TOTAL_TIMEOUT_MS = 30_000;
/** the name of the currency is a nicety: it is waited for this long and no longer */
const ASSET_WAIT_MS = 3_000;

const TYPE = {
    ERROR: 50,
    HEARTBEAT: 51,
    APP_AUTH_REQ: 2100,
    APP_AUTH_RES: 2101,
    ACCOUNT_AUTH_REQ: 2102,
    ACCOUNT_AUTH_RES: 2103,
    ASSET_LIST_REQ: 2112,
    ASSET_LIST_RES: 2113,
    TRADER_REQ: 2121,
    TRADER_RES: 2122,
    OA_ERROR: 2142,
    ACCOUNTS_BY_TOKEN_REQ: 2149,
    ACCOUNTS_BY_TOKEN_RES: 2150,
} as const;

/** the requests this probe may send: anything else is refused before it reaches the socket */
const MAY_SEND: ReadonlyMap<string, number> = new Map([
    ['ProtoOAApplicationAuthReq', TYPE.APP_AUTH_REQ],
    ['ProtoOAGetAccountListByAccessTokenReq', TYPE.ACCOUNTS_BY_TOKEN_REQ],
    ['ProtoOAAccountAuthReq', TYPE.ACCOUNT_AUTH_REQ],
    ['ProtoOATraderReq', TYPE.TRADER_REQ],
    ['ProtoOAAssetListReq', TYPE.ASSET_LIST_REQ],
]);
const ANSWER: Record<number, string> = {
    [TYPE.APP_AUTH_RES]: 'ProtoOAApplicationAuthRes',
    [TYPE.ACCOUNTS_BY_TOKEN_RES]: 'ProtoOAGetAccountListByAccessTokenRes',
    [TYPE.ACCOUNT_AUTH_RES]: 'ProtoOAAccountAuthRes',
    [TYPE.TRADER_RES]: 'ProtoOATraderRes',
    [TYPE.ASSET_LIST_RES]: 'ProtoOAAssetListRes',
};

let rootPromise: Promise<protobuf.Root> | null = null;
function loadRoot(): Promise<protobuf.Root> {
    rootPromise ??= (async () => {
        const root = new protobuf.Root();
        const dir = path.join(process.cwd(), 'proto');
        for (const f of ['OpenApiCommonMessages.proto', 'OpenApiCommonModelMessages.proto', 'OpenApiMessages.proto']) {
            await root.load(path.join(dir, f), { keepCase: true });
        }
        return root;
    })();
    return rootPromise;
}

type Num = number | { toString(): string } | null | undefined;
const num = (v: Num) => (typeof v === 'number' ? v : Number(v?.toString?.() ?? v ?? 0));

/** a failure of one step: our code, or the broker's */
class StepFailed extends Error {
    constructor(
        readonly code: string,
        readonly description: string | null = null,
        readonly granted?: number,
    ) {
        super(code);
    }
}

/** a message that lacks a field the .proto marks required still carries what was decoded */
function decode(root: protobuf.Root, typeName: string, payload: Uint8Array): any {
    try {
        return root.lookupType(typeName).decode(payload);
    } catch (e) {
        const partial = (e as { instance?: unknown } | null)?.instance;
        if (partial) return partial;
        throw new StepFailed('UNREADABLE_ANSWER');
    }
}

export async function runProbe(target: ProbeTarget, opts: ProbeOptions): Promise<ProbeResult> {
    const steps: ProbeStep[] = PROBE_STEPS.map((name) => ({ name, ok: null, ms: null, detail: null }));
    const stepTimeout = opts.stepTimeoutMs ?? STEP_TIMEOUT_MS;
    const deadline = Date.now() + (opts.totalTimeoutMs ?? TOTAL_TIMEOUT_MS);
    let ws: WebSocket | null = null;
    let counter = 0;
    const waiting = new Map<string, { resolve: (m: any) => void; reject: (e: unknown) => void }>();
    let closedWhy: string | null = null;

    const failAll = (code: string) => {
        closedWhy ??= code;
        for (const w of waiting.values()) w.reject(new StepFailed(code));
        waiting.clear();
    };

    /** runs one step under its own clock and the clock of the whole test */
    const within = <T>(work: Promise<T>): Promise<T> => {
        // a step that lost the race may still fail later (the socket closes): that is not an unhandled error
        work.catch(() => undefined);
        const left = Math.min(stepTimeout, deadline - Date.now());
        if (left <= 0) return Promise.reject(new StepFailed('TIMEOUT'));
        let timer: NodeJS.Timeout;
        const clock = new Promise<never>((_r, reject) => {
            timer = setTimeout(() => reject(new StepFailed('TIMEOUT')), left);
        });
        return Promise.race([work, clock]).finally(() => clearTimeout(timer));
    };

    const run = async (name: ProbeStepName, work: () => Promise<string>): Promise<void> => {
        const step = steps.find((s) => s.name === name)!;
        const t0 = Date.now();
        try {
            step.detail = await within(work());
            step.ok = true;
        } catch (e) {
            step.ok = false;
            throw Object.assign(e instanceof StepFailed ? e : new StepFailed('UNEXPECTED'), { step: name });
        } finally {
            step.ms = Date.now() - t0;
        }
    };

    try {
        if (!probeHostAllowed(opts.host, target.mode, opts.allowLocal)) {
            steps[0].ok = false;
            steps[0].ms = 0;
            return { ok: false, steps, failure: { code: 'HOST_NOT_ALLOWED', step: 'connect', description: null } };
        }
        const root = await loadRoot();
        const ProtoMessage = root.lookupType('ProtoMessage');

        const request = (typeName: string, payload: Record<string, unknown>): Promise<any> => {
            const payloadType = MAY_SEND.get(typeName);
            // the probe reads: a request that is not on its list never leaves
            if (payloadType === undefined) return Promise.reject(new StepFailed('NOT_A_READ'));
            if (!ws || ws.readyState !== WebSocket.OPEN) return Promise.reject(new StepFailed(closedWhy ?? 'CLOSED'));
            const clientMsgId = `probe_${++counter}`;
            const type = root.lookupType(typeName);
            const frame = ProtoMessage.encode(
                ProtoMessage.create({ payloadType, payload: type.encode(type.create(payload)).finish(), clientMsgId }),
            ).finish();
            return new Promise((resolve, reject) => {
                waiting.set(clientMsgId, { resolve, reject });
                ws!.send(frame, (err) => {
                    if (err) {
                        waiting.delete(clientMsgId);
                        reject(new StepFailed('CLOSED'));
                    }
                });
            });
        };

        await run('connect', async () => {
            await new Promise<void>((resolve, reject) => {
                ws = new WebSocket(`${opts.scheme}://${opts.host}:${opts.port}`, { handshakeTimeout: stepTimeout });
                ws.once('open', () => resolve());
                ws.once('error', () => reject(new StepFailed('CONNECT_FAILED')));
                ws.on('close', () => failAll('CLOSED'));
                ws.on('error', () => failAll('CLOSED'));
                ws.on('message', (data: Buffer) => {
                    let m: { payloadType: number; clientMsgId?: string; payload: Uint8Array };
                    try {
                        m = ProtoMessage.decode(data) as unknown as typeof m;
                    } catch {
                        return;
                    }
                    const asked = m.clientMsgId;
                    const w = asked ? waiting.get(asked) : undefined;
                    if (!asked || !w) return; // events, heartbeats and anything not asked for are ignored
                    waiting.delete(asked);
                    if (m.payloadType === TYPE.OA_ERROR || m.payloadType === TYPE.ERROR) {
                        const err = decode(
                            root,
                            m.payloadType === TYPE.OA_ERROR ? 'ProtoOAErrorRes' : 'ProtoErrorRes',
                            m.payload,
                        );
                        w.reject(
                            new StepFailed(
                                String(err.errorCode || 'BROKER_ERROR').slice(0, 60),
                                err.description ? String(err.description).slice(0, 200) : null,
                            ),
                        );
                        return;
                    }
                    const typeName = ANSWER[m.payloadType];
                    try {
                        w.resolve(typeName ? decode(root, typeName, m.payload) : {});
                    } catch (e) {
                        w.reject(e);
                    }
                });
            });
            return `${opts.host} answered`;
        });

        await run('application', async () => {
            await request('ProtoOAApplicationAuthReq', {
                clientId: target.clientId,
                clientSecret: target.clientSecret,
            });
            return 'the application was accepted';
        });

        let live: boolean | null = null;
        await run('token', async () => {
            const res = await request('ProtoOAGetAccountListByAccessTokenReq', { accessToken: target.accessToken });
            const accounts = (res?.ctidTraderAccount ?? []) as Array<{ ctidTraderAccountId?: Num; isLive?: boolean }>;
            const mine = accounts.find((a) => num(a.ctidTraderAccountId) === target.accountId);
            // how many, and whether this one: never the ids of the others
            if (!mine) throw new StepFailed('ACCOUNT_NOT_GRANTED', null, accounts.length);
            live = mine.isLive === true;
            if (live !== (target.mode === 'LIVE')) throw new StepFailed('WRONG_MODE', null, accounts.length);
            return `the token grants ${accounts.length} account${accounts.length === 1 ? '' : 's'}; this one is among them (${live ? 'LIVE' : 'DEMO'})`;
        });

        if (opts.skipSession) {
            for (const name of ['account', 'trader'] as const) {
                const step = steps.find((s) => s.name === name)!;
                step.ok = true;
                step.ms = 0;
                step.detail = opts.skipSession;
            }
            return { ok: true, steps };
        }

        await run('account', async () => {
            await request('ProtoOAAccountAuthReq', {
                ctidTraderAccountId: target.accountId,
                accessToken: target.accessToken,
            });
            return 'signed in to the account';
        });

        const trader: ProbeTrader = { balance: null, currency: null, leverage: null, broker: null, live };
        await run('trader', async () => {
            const res = await request('ProtoOATraderReq', { ctidTraderAccountId: target.accountId });
            const t = res?.trader as
                | {
                      balance?: Num;
                      moneyDigits?: Num;
                      leverageInCents?: Num;
                      brokerName?: string;
                      depositAssetId?: Num;
                  }
                | undefined;
            if (!t) throw new StepFailed('UNREADABLE_ANSWER');
            const digits = t.moneyDigits != null ? num(t.moneyDigits) : 2;
            trader.balance = t.balance != null ? num(t.balance) / 10 ** digits : null;
            trader.leverage = t.leverageInCents != null ? num(t.leverageInCents) / 100 : null;
            trader.broker = t.brokerName ? String(t.brokerName).slice(0, 80) : null;
            // the name of the deposit asset: asked for, and left out if the broker does not answer in time
            if (t.depositAssetId != null) {
                try {
                    const asked = request('ProtoOAAssetListReq', { ctidTraderAccountId: target.accountId });
                    asked.catch(() => undefined);
                    const assets = await Promise.race([
                        asked,
                        new Promise<never>((_r, reject) =>
                            setTimeout(() => reject(new StepFailed('TIMEOUT')), ASSET_WAIT_MS).unref(),
                        ),
                    ]);
                    const asset = ((assets?.asset ?? []) as Array<{ assetId?: Num; name?: string }>).find(
                        (a) => num(a.assetId) === num(t.depositAssetId),
                    );
                    trader.currency = asset?.name ? String(asset.name).slice(0, 12) : null;
                } catch {
                    trader.currency = null;
                }
            }
            return 'the account details were read';
        });
        return { ok: true, steps, trader };
    } catch (e) {
        const f = e as StepFailed & { step?: ProbeStepName };
        return {
            ok: false,
            steps,
            failure: {
                code: f.code ?? 'UNEXPECTED',
                step: f.step ?? 'connect',
                description: f.description ?? null,
                ...(f.granted !== undefined ? { granted: f.granted } : {}),
            },
        };
    } finally {
        failAll('CLOSED');
        try {
            (ws as WebSocket | null)?.terminate();
        } catch {
            /* already closed */
        }
    }
}
