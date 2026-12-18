/**
 * POST /api/ctrader-accounts/:id/test, "Test connection", in the real application against a stub
 * broker on 127.0.0.1 (the service itself signs in to the same stub as the environment account).
 *
 *  - an operator may press it, a viewer may not; nothing is changed and no token is renewed
 *  - a saved account: the five steps and the trader details; the account in use: the test stops
 *    before a second sign-in and says why
 *  - each failure comes back in words with its steps: a refused application, a token that does not
 *    grant the account, an expired token, live where demo was saved
 *  - one test of an account at a time, six in a minute; each test is in the audit log by its result
 *  - no token, no secret, no id of another account and no whole account id in an answer, the audit
 *    log or a log line
 */
import { after, before, beforeEach, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { join, resolve } from 'node:path';
import protobuf from 'protobufjs';
import request from 'supertest';
import { WebSocketServer, type WebSocket } from 'ws';
import { ADMIN, startApp, type TestApp } from './helpers/app.mts';

const PROTO = resolve(import.meta.dirname, '../../proto');

// made-up values
const SERVER_APP = { clientId: '10001_serverAppClientId0077', clientSecret: 'server-app-secret-IIII9999' };
const OWN_APP = { clientId: '20481_ownAppClientId0001xyz9', clientSecret: 'own-app-secret-JJJJ0000' };
const BAD_APP = { clientId: 'bad00_wrongAppClientId0002', clientSecret: 'wrong-app-secret-KKKK1111' };
const ENV_TOKEN = { access: 'env-access-token-AAAA1111', refresh: 'env-refresh-token-BBBB2222' };
const T1 = { access: 'first-access-token-CCCC3333', refresh: 'first-refresh-token-DDDD4444' };
const T2 = { access: 'second-access-token-EEEE5555', refresh: 'second-refresh-token-FFFF6666' };
const EXPIRED = { access: 'expired-access-token-GGGG7777', refresh: 'expired-refresh-token-HHHH8888' };
const SECRETS = [
    ...Object.values(SERVER_APP),
    ...Object.values(OWN_APP),
    ...Object.values(BAD_APP),
    ...[ENV_TOKEN, T1, T2, EXPIRED].flatMap((t) => Object.values(t)),
];
const ENV_ACCOUNT = 40000111;
/** which accounts each access token grants, as the stub answers; a token not listed is expired */
const GRANTS: Record<string, Array<{ id: number; live: boolean }>> = {
    [ENV_TOKEN.access]: [
        { id: ENV_ACCOUNT, live: false },
        { id: 40000112, live: false },
    ],
    [T1.access]: [
        { id: 40000777, live: false },
        { id: 40000999, live: true },
    ],
    [T2.access]: [{ id: 40000999, live: true }],
};
const ALL_IDS = ['40000111', '40000112', '40000777', '40000999', '40000888', '40000555'];
const TYPE = { APP: 2100, ACCOUNT: 2102, ASSETS: 2112, TRADER: 2121, ERROR: 2142, ACCOUNTS: 2149, REFRESH: 2173 };

/** the stub broker: it signs in whoever asks, answers the reads of a test, and ignores everything else */
const stub = { seen: [] as number[], slowMs: 0, port: 0, close: async () => {} };
async function startStub() {
    const root = new protobuf.Root();
    for (const f of ['OpenApiCommonMessages.proto', 'OpenApiCommonModelMessages.proto', 'OpenApiMessages.proto']) {
        await root.load(join(PROTO, f), { keepCase: true });
    }
    const PM = root.lookupType('ProtoMessage');
    const wss = new WebSocketServer({ port: 0, host: '127.0.0.1' });
    await new Promise((r) => wss.once('listening', r));
    const send = (ws: WebSocket, clientMsgId: string, typeName: string, payloadType: number, payload: object) => {
        const type = root.lookupType(typeName);
        const frame = PM.encode(
            PM.create({ payloadType, clientMsgId, payload: type.encode(type.create(payload)).finish() }),
        ).finish();
        setTimeout(() => ws.readyState === ws.OPEN && ws.send(frame), stub.slowMs);
    };
    const refuse = (ws: WebSocket, id: string, errorCode: string) =>
        send(ws, id, 'ProtoOAErrorRes', TYPE.ERROR, { errorCode, description: 'refused by the stub' });
    wss.on('connection', (ws) => {
        ws.on('message', (buf: Buffer) => {
            const m = PM.decode(buf) as unknown as { payloadType: number; clientMsgId: string; payload: Uint8Array };
            stub.seen.push(m.payloadType);
            const body = (name: string) => root.lookupType(name).decode(m.payload) as unknown as Record<string, any>;
            if (m.payloadType === TYPE.APP) {
                const req = body('ProtoOAApplicationAuthReq');
                if (String(req.clientId).startsWith('bad')) return refuse(ws, m.clientMsgId, 'CH_CLIENT_AUTH_FAILURE');
                return send(ws, m.clientMsgId, 'ProtoOAApplicationAuthRes', 2101, {});
            }
            if (m.payloadType === TYPE.ACCOUNTS) {
                const req = body('ProtoOAGetAccountListByAccessTokenReq');
                const granted = GRANTS[String(req.accessToken)];
                if (!granted) return refuse(ws, m.clientMsgId, 'CH_ACCESS_TOKEN_INVALID');
                return send(ws, m.clientMsgId, 'ProtoOAGetAccountListByAccessTokenRes', 2150, {
                    accessToken: req.accessToken,
                    ctidTraderAccount: granted.map((g) => ({
                        ctidTraderAccountId: g.id,
                        isLive: g.live,
                        traderLogin: 5550000,
                    })),
                });
            }
            if (m.payloadType === TYPE.ACCOUNT) {
                const req = body('ProtoOAAccountAuthReq');
                return send(ws, m.clientMsgId, 'ProtoOAAccountAuthRes', 2103, {
                    ctidTraderAccountId: req.ctidTraderAccountId,
                });
            }
            if (m.payloadType === TYPE.TRADER) {
                const req = body('ProtoOATraderReq');
                return send(ws, m.clientMsgId, 'ProtoOATraderRes', 2122, {
                    ctidTraderAccountId: req.ctidTraderAccountId,
                    trader: {
                        ctidTraderAccountId: req.ctidTraderAccountId,
                        balance: 1_025_050,
                        depositAssetId: 15,
                        leverageInCents: 50_000,
                        brokerName: 'Made-up Broker',
                        moneyDigits: 2,
                        traderLogin: 5550000,
                    },
                });
            }
            if (m.payloadType === TYPE.ASSETS) {
                const req = body('ProtoOAAssetListReq');
                return send(ws, m.clientMsgId, 'ProtoOAAssetListRes', 2113, {
                    ctidTraderAccountId: req.ctidTraderAccountId,
                    asset: [{ assetId: 15, name: 'USD' }],
                });
            }
            // anything else (what the running service asks once signed in): no answer
        });
    });
    stub.port = (wss.address() as { port: number }).port;
    stub.close = () =>
        new Promise<void>((r) => {
            for (const c of wss.clients) c.terminate();
            wss.close(() => r());
        });
}

let t: TestApp;
before(async () => {
    await startStub();
    t = await startApp({
        CTRADER_PORT: String(stub.port),
        APP_ID: SERVER_APP.clientId,
        APP_SECRET: SERVER_APP.clientSecret,
        ACCESS_TOKEN: ENV_TOKEN.access,
        REFRESH_TOKEN: ENV_TOKEN.refresh,
        DEMO_ACCOUNT_ID: String(ENV_ACCOUNT),
    });
    captureLogs();
    // the service itself signs in to the stub as the account of the environment
    const t0 = Date.now();
    while (!ctrader().isAuthorized) {
        if (Date.now() - t0 > 8000) throw new Error('the service did not sign in to the stub');
        await new Promise((r) => setTimeout(r, 50));
    }
});
after(async () => {
    await t.close();
    await stub.close();
});

type Agent = ReturnType<typeof request.agent>;
type Session = { agent: Agent; csrf: string };
async function login(username: string, password: string): Promise<Session> {
    const agent = request.agent(t.server);
    const res = await agent.post('/api/auth/login').send({ username, password }).expect(200);
    return { agent, csrf: res.body.csrfToken as string };
}
const admin = () => login(ADMIN.username, ADMIN.password);
const PASSWORD = 'Role-Pass-13579';
const as = (role: 'viewer' | 'operator' | 'demo') => login(`${role}1`, PASSWORD);

const ctrader = () => t.get<Record<string, any>>('ctrader/ctrader.service.js#CtraderService');
const accounts = () =>
    t.get<Record<string, any>>('ctrader-accounts/ctrader-accounts.service.js#CtraderAccountsService');
const audit = async () =>
    (await t.get<any>('audit/audit.service.js#AuditService').list(200)).items as Array<Record<string, any>>;
const logged: string[] = [];
function captureLogs() {
    const sink = (m: unknown) => void logged.push(String(m));
    const logger = { log: sink, warn: sink, error: sink, debug: sink, verbose: sink };
    for (const svc of [
        accounts(),
        t.get<any>('ctrader-accounts/ctrader-accounts.controller.js#CtraderAccountsController'),
    ]) {
        Object.defineProperty(svc, 'logger', { value: logger, configurable: true, writable: true });
    }
}

async function fresh() {
    await t.resetData();
    const users = t.get<any>('users/users.service.js#UsersService');
    for (const role of ['viewer', 'operator', 'demo']) {
        await users.create({ username: `${role}1`, name: role, role, password: PASSWORD, mustChangePassword: false });
    }
    accounts().tested.clear();
    accounts().now = Date.now;
    stub.slowMs = 0;
    stub.seen.length = 0;
    logged.length = 0;
}
const save = async (a: Session, body: object) =>
    (await a.agent.post('/api/ctrader-accounts').set('x-csrf-token', a.csrf).send(body).expect(201)).body.id as string;
const run = (s: Session, id: string) =>
    s.agent.post(`/api/ctrader-accounts/${id}/test`).set('x-csrf-token', s.csrf).send({});
const stepsBy = (res: { body: Record<string, any> }) =>
    Object.fromEntries((res.body.steps as Array<{ name: string; ok: boolean | null }>).map((s) => [s.name, s.ok]));
/** nothing that was sent to the broker, and no account id in full, is in what a test answers or audits */
const clean = (text: string) => {
    for (const secret of SECRETS) assert.ok(!text.includes(secret), `a secret: ${secret}`);
    for (const id of ALL_IDS) assert.ok(!text.includes(id), `an account id in full: ${id}`);
};
/** no token and no secret (a log line or an audit row of another action may name an account id, as before) */
const noSecret = (text: string) => {
    for (const secret of SECRETS) assert.ok(!text.includes(secret), `a secret: ${secret}`);
};
const testRows = async () => (await audit()).filter((r) => r.action === 'ctrader_account.test');

describe('Test connection', () => {
    beforeEach(fresh);

    it('a saved account: an operator runs it, the five steps pass, the trader details come back, and nothing was changed or renewed', async () => {
        const id = await save(await admin(), {
            label: 'Second demo',
            mode: 'DEMO',
            accountId: 40000777,
            accessToken: T1.access,
            refreshToken: T1.refresh,
        });
        const before = (await t.collection('ctrader_accounts').findOne({ label: 'Second demo' }))!;
        stub.seen.length = 0;
        const res = await run(await as('operator'), id).expect(200);
        assert.equal(res.body.ok, true);
        assert.deepEqual(res.body.account, { label: 'Second demo', mode: 'DEMO', accountId: '•••0777' });
        assert.deepEqual(stepsBy(res), {
            connect: true,
            application: true,
            token: true,
            account: true,
            trader: true,
        });
        for (const s of res.body.steps as Array<{ ms: number; detail: string }>) {
            assert.ok(s.ms >= 0);
            assert.ok(s.detail.length > 5);
        }
        assert.equal(res.body.steps[2].detail, 'the token grants 2 accounts; this one is among them (DEMO)');
        assert.deepEqual(res.body.trader, {
            balance: 10250.5,
            currency: 'USD',
            leverage: 500,
            broker: 'Made-up Broker',
            live: false,
        });
        assert.equal(res.body.error, undefined);
        assert.match(String(res.body.testedAt), /^\d{4}-\d{2}-\d{2}T/);
        clean(JSON.stringify(res.body));

        // a test of its own: the application sign-in, the token's accounts, the account, the trader, the assets
        const mine = stub.seen.filter((p) =>
            [TYPE.APP, TYPE.ACCOUNTS, TYPE.ACCOUNT, TYPE.TRADER, TYPE.ASSETS].includes(p),
        );
        assert.deepEqual(mine, [TYPE.APP, TYPE.ACCOUNTS, TYPE.ACCOUNT, TYPE.TRADER, TYPE.ASSETS]);
        assert.ok(!stub.seen.includes(TYPE.REFRESH), 'no token is renewed');
        const after = (await t.collection('ctrader_accounts').findOne({ label: 'Second demo' }))!;
        assert.equal(after.accessTokenSealed, before.accessTokenSealed, 'the record is as it was');
        assert.equal(after.refreshTokenSealed, before.refreshTokenSealed);
        assert.equal(ctrader().isAuthorized, true, 'the session of the service was not touched');
        assert.equal(ctrader().activeAccountId, ENV_ACCOUNT);

        const row = (await audit()).find((r) => r.action === 'ctrader_account.test')!;
        assert.equal(row.target, 'Second demo');
        assert.equal(row.success, true);
        assert.deepEqual(row.detail, { mode: 'DEMO', ok: true });
        assert.equal(row.actor.username, 'operator1');
        clean(JSON.stringify(await testRows()));
        noSecret(JSON.stringify(await audit()));
        for (const line of logged) noSecret(line);
    });

    it('a viewer may not; the demo role presses it and nothing is sent; an account that is not there says so with its steps', async () => {
        const id = await save(await admin(), {
            label: 'Second demo',
            mode: 'DEMO',
            accountId: 40000777,
            accessToken: T1.access,
        });
        stub.seen.length = 0;
        await run(await as('viewer'), id).expect(403);
        const demo = await run(await as('demo'), id).expect(200);
        assert.equal(demo.body.simulated, true);
        assert.ok(!stub.seen.includes(TYPE.ACCOUNTS), 'nothing reached the broker');
        const a = await admin();
        const gone = await run(a, '64b0000000000000000000ff').expect(404);
        assert.match(String(gone.body.steps[0]), /reload the page/);
        await run(a, 'not-an-id').expect(400);
        await request(t.server).post(`/api/ctrader-accounts/${id}/test`).expect(401);
    });

    it('the account in use: the test stops before a second sign-in to it, and says why', async () => {
        stub.seen.length = 0;
        const res = await run(await as('operator'), 'environment').expect(200);
        assert.equal(res.body.ok, true);
        assert.deepEqual(res.body.account, { label: 'Server environment', mode: 'DEMO', accountId: '•••0111' });
        assert.deepEqual(stepsBy(res), {
            connect: true,
            application: true,
            token: true,
            account: true,
            trader: true,
        });
        assert.match(
            String(res.body.steps[3].detail),
            /^not asked: the service is signed in to this account right now/,
        );
        assert.equal(res.body.trader, undefined);
        const mine = stub.seen.filter((p) => [TYPE.APP, TYPE.ACCOUNTS, TYPE.ACCOUNT].includes(p));
        assert.deepEqual(mine, [TYPE.APP, TYPE.ACCOUNTS], 'no account sign-in on a second socket');
        assert.equal(ctrader().isAuthorized, true);
        clean(JSON.stringify(res.body));
    });

    it("an account on the server's tokens and application is tested with them", async () => {
        const id = await save(await admin(), { label: 'Same login', mode: 'DEMO', accountId: 40000112 });
        const res = await run(await as('operator'), id).expect(200);
        assert.equal(res.body.ok, true);
        assert.equal(res.body.trader.balance, 10250.5);
        clean(JSON.stringify(res.body));
    });

    it('each failure: where it stopped, the reason in words, and what to do about it', async () => {
        const a = await admin();
        const refused = await save(a, {
            label: 'Wrong app',
            mode: 'DEMO',
            accountId: 40000777,
            accessToken: T1.access,
            refreshToken: T1.refresh,
            ...BAD_APP,
        });
        const notGranted = await save(a, {
            label: 'Not granted',
            mode: 'DEMO',
            accountId: 40000555,
            accessToken: T2.access,
            refreshToken: T2.refresh,
            ...OWN_APP,
        });
        const expired = await save(a, {
            label: 'Expired',
            mode: 'DEMO',
            accountId: 40000888,
            accessToken: EXPIRED.access,
            refreshToken: EXPIRED.refresh,
        });
        const op = await as('operator');

        let res = await run(op, refused).expect(200);
        assert.equal(res.body.ok, false);
        assert.deepEqual(stepsBy(res), {
            connect: true,
            application: false,
            token: null,
            account: null,
            trader: null,
        });
        assert.equal(res.body.error.code, 'CH_CLIENT_AUTH_FAILURE');
        assert.equal(res.body.error.step, 'application');
        assert.match(
            String(res.body.error.message),
            /^cTrader did not accept the application: the client id or the client secret is wrong/,
        );
        assert.match(String(res.body.error.steps[1]), /press "Change" on "Wrong app", choose "Enter my own"/);
        assert.equal(res.body.trader, undefined);
        clean(JSON.stringify(res.body));

        res = await run(op, notGranted).expect(200);
        assert.deepEqual(stepsBy(res), {
            connect: true,
            application: true,
            token: false,
            account: null,
            trader: null,
        });
        assert.equal(res.body.error.code, 'ACCOUNT_NOT_GRANTED');
        assert.equal(
            res.body.error.message,
            'the access token does not grant this account: it grants 1 account, and this one is not among them',
        );
        assert.match(String(res.body.error.steps[0]), /^Check the account id of the record/);
        clean(JSON.stringify(res.body));

        stub.seen.length = 0;
        res = await run(op, expired).expect(200);
        assert.equal(res.body.error.code, 'CH_ACCESS_TOKEN_INVALID');
        assert.equal(res.body.error.step, 'token');
        assert.equal(res.body.error.message, 'the access token is expired or was revoked: renew it');
        assert.match(String(res.body.error.steps[0]), /^This test never renews a token/);
        assert.match(String(res.body.error.steps[3]), /press "Change" on "Expired", enter both tokens/);
        assert.ok(!stub.seen.includes(TYPE.REFRESH), 'an expired token is reported, not renewed');
        assert.equal((await t.collection('ctrader_accounts').findOne({ label: 'Expired' }))!.refreshedAt ?? null, null);
        clean(JSON.stringify(res.body));

        // live at the broker, saved as demo (the token of the first account grants a live one too)
        const wrongMode = await save(a, {
            label: 'Saved as demo',
            mode: 'DEMO',
            accountId: 40000999,
            accessToken: 'another-access-token-LLLL2222',
        });
        GRANTS['another-access-token-LLLL2222'] = [{ id: 40000999, live: true }];
        res = await run(op, wrongMode).expect(200);
        assert.equal(res.body.error.code, 'WRONG_MODE');
        assert.equal(res.body.error.message, 'cTrader says this account is LIVE, but it is saved as DEMO');
        assert.match(String(res.body.error.steps[0]), /press "Remove" on "Saved as demo"/);
        assert.deepEqual(stepsBy(res), {
            connect: true,
            application: true,
            token: false,
            account: null,
            trader: null,
        });

        // every one of them is in the audit log by its result, and none of it holds a secret
        const rows = (await audit()).filter((r) => r.action === 'ctrader_account.test');
        assert.equal(rows.length, 4);
        assert.ok(rows.every((r) => r.success === false));
        assert.deepEqual(rows.find((r) => r.target === 'Expired')!.detail, {
            mode: 'DEMO',
            ok: false,
            failedAt: 'token',
            code: 'CH_ACCESS_TOKEN_INVALID',
        });
        const trail = JSON.stringify(await audit());
        for (const s of [...SECRETS, 'another-access-token-LLLL2222']) assert.ok(!trail.includes(s));
        clean(JSON.stringify(rows));
        for (const line of logged) noSecret(line);
    });

    it('no answer in time: a timeout, said as such', async () => {
        const id = await save(await admin(), {
            label: 'Second demo',
            mode: 'DEMO',
            accountId: 40000777,
            accessToken: T1.access,
        });
        accounts().testTimeouts = { stepTimeoutMs: 150 };
        stub.slowMs = 600;
        try {
            const res = await run(await as('operator'), id).expect(200);
            assert.equal(res.body.ok, false);
            assert.equal(res.body.error.code, 'TIMEOUT');
            assert.equal(res.body.error.message, 'cTrader did not answer in time');
            assert.equal(res.body.error.step, 'application');
        } finally {
            accounts().testTimeouts = {};
            stub.slowMs = 0;
        }
    });

    it('one test of an account at a time, and six in a minute', async () => {
        const id = await save(await admin(), {
            label: 'Second demo',
            mode: 'DEMO',
            accountId: 40000777,
            accessToken: T1.access,
        });
        const op = await as('operator');
        // two at once: the second is told to wait for the first
        stub.slowMs = 150;
        const [one, two] = await Promise.all([run(op, id), run(op, id)]);
        stub.slowMs = 0;
        const statuses = [one.status, two.status].sort();
        assert.deepEqual(statuses, [200, 409]);
        const busy = one.status === 409 ? one : two;
        assert.equal(busy.body.message, 'A test of "Second demo" is running already');
        assert.match(String(busy.body.steps[0]), /^Wait for its result/);

        // six in a minute, then it says how long to wait; another account is not held back
        accounts().tested.clear();
        const t0 = Date.now();
        accounts().now = () => t0;
        for (let i = 0; i < 6; i++) await run(op, id).expect(200);
        const over = await run(op, id).expect(429);
        assert.equal(over.body.message, '"Second demo" was tested six times in the last minute');
        assert.equal(over.body.retryAfterSec, 60);
        assert.match(String(over.body.steps[0]), /^Wait 60 seconds/);
        await run(op, 'environment').expect(200);
        accounts().now = () => t0 + 61_000;
        await run(op, id).expect(200);
    });
});
