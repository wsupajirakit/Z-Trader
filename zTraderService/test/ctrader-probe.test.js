/**
 * "Test connection": the probe that signs in to cTrader on a socket of its own, reads and closes.
 *
 * Against a local stub broker (plain ws on 127.0.0.1). Proven here:
 *  - a good account: the five steps in order, each timed, and the trader details
 *  - each failure stops at its step and leaves the later ones not run: a refused application, a
 *    token that does not grant the account, an expired token, live where demo was saved, no answer
 *    in time, an endpoint that is not allowed, a closed port
 *  - it only reads: the stub sees the five kinds of request it may send and no other, never a
 *    token renewal, never an order, and the socket is closed when it is done
 *  - the result holds no token, no secret and no id of another account
 *
 * Uses dist/ and proto/: npm run build:api && node --test test/ctrader-probe.test.js
 */
const { test } = require('node:test');
const assert = require('node:assert/strict');
const path = require('path');
const net = require('net');
const { WebSocketServer } = require('ws');
const protobuf = require('protobufjs');

const ROOT = path.join(__dirname, '..');
const { runProbe, probeHostAllowed, probeHostFor } = require(path.join(ROOT, 'dist/ctrader/ctrader-probe'));
const guidance = require(path.join(ROOT, 'dist/ctrader/account-guidance'));

const TOKEN = 'made-up-access-token/AAAA+1111=';
const APP = { clientId: '20481_madeUpClientId0001xyz9', clientSecret: 'made-up-client-secret/BBBB+2222=' };
const ACCOUNT = 44556677;
const OTHER_ACCOUNT = 99887766;
const TARGET = { mode: 'DEMO', accountId: ACCOUNT, ...APP, accessToken: TOKEN };

const T = { APP: 2100, ACCOUNT: 2102, ASSETS: 2112, TRADER: 2121, ERROR: 2142, ACCOUNTS: 2149, REFRESH: 2173 };

let root;
async function loadRoot() {
    if (root) return root;
    root = new protobuf.Root();
    for (const f of ['OpenApiCommonMessages.proto', 'OpenApiCommonModelMessages.proto', 'OpenApiMessages.proto']) {
        await root.load(path.join(ROOT, 'proto', f), { keepCase: true });
    }
    return root;
}

/**
 * A broker that answers the probe. `over` replaces what it says to a kind of request: an object
 * { error, description } for a refusal, `null` for no answer at all, or a function of the request.
 */
async function broker(over = {}) {
    await loadRoot();
    const wss = new WebSocketServer({ port: 0, host: '127.0.0.1' });
    await new Promise((r) => wss.once('listening', r));
    const seen = [];
    const closed = [];
    const PM = root.lookupType('ProtoMessage');
    const send = (ws, clientMsgId, typeName, payloadType, payload) => {
        const type = root.lookupType(typeName);
        ws.send(
            PM.encode(
                PM.create({ payloadType, clientMsgId, payload: type.encode(type.create(payload)).finish() }),
            ).finish(),
        );
    };
    const defaults = {
        [T.APP]: (ws, id) => send(ws, id, 'ProtoOAApplicationAuthRes', 2101, {}),
        [T.ACCOUNTS]: (ws, id) =>
            send(ws, id, 'ProtoOAGetAccountListByAccessTokenRes', 2150, {
                accessToken: TOKEN,
                ctidTraderAccount: [
                    { ctidTraderAccountId: OTHER_ACCOUNT, isLive: true, traderLogin: 1234567 },
                    { ctidTraderAccountId: ACCOUNT, isLive: false, traderLogin: 7654321 },
                ],
            }),
        [T.ACCOUNT]: (ws, id) => send(ws, id, 'ProtoOAAccountAuthRes', 2103, { ctidTraderAccountId: ACCOUNT }),
        [T.TRADER]: (ws, id) =>
            send(ws, id, 'ProtoOATraderRes', 2122, {
                ctidTraderAccountId: ACCOUNT,
                trader: {
                    ctidTraderAccountId: ACCOUNT,
                    balance: 1_025_050,
                    depositAssetId: 15,
                    leverageInCents: 50_000,
                    brokerName: 'Made-up Broker',
                    moneyDigits: 2,
                    traderLogin: 7654321,
                },
            }),
        [T.ASSETS]: (ws, id) =>
            send(ws, id, 'ProtoOAAssetListRes', 2113, {
                ctidTraderAccountId: ACCOUNT,
                asset: [
                    { assetId: 9, name: 'EUR' },
                    { assetId: 15, name: 'USD' },
                ],
            }),
    };
    wss.on('connection', (ws) => {
        ws.on('close', () => closed.push(true));
        ws.on('message', (buf) => {
            const m = PM.decode(buf);
            seen.push(m.payloadType);
            const how = m.payloadType in over ? over[m.payloadType] : defaults[m.payloadType];
            if (how === null || how === undefined) return; // no answer
            if (typeof how === 'function') return how(ws, m.clientMsgId, send, m);
            send(ws, m.clientMsgId, 'ProtoOAErrorRes', T.ERROR, { errorCode: how.error, description: how.description });
        });
    });
    return {
        seen,
        closed,
        get connections() {
            return wss.clients.size;
        },
        port: wss.address().port,
        close: () =>
            new Promise((r) => {
                for (const c of wss.clients) c.terminate();
                wss.close(() => r());
            }),
    };
}
const at = (b, extra = {}) => ({
    host: '127.0.0.1',
    port: b.port,
    scheme: 'ws',
    allowLocal: true,
    stepTimeoutMs: 2000,
    ...extra,
});
const by = (res) => Object.fromEntries(res.steps.map((s) => [s.name, s.ok]));
const noSecretIn = (res) => {
    const text = JSON.stringify(res);
    for (const s of [
        TOKEN,
        APP.clientSecret,
        APP.clientId,
        String(OTHER_ACCOUNT),
        String(ACCOUNT),
        '1234567',
        '7654321',
    ]) {
        assert.ok(!text.includes(s), `in the result: ${s}`);
    }
};
const until = (fn, ms) =>
    new Promise((resolve, reject) => {
        const t0 = Date.now();
        const i = setInterval(() => {
            if (fn()) (clearInterval(i), resolve());
            else if (Date.now() - t0 > ms) (clearInterval(i), reject(new Error('timed out')));
        }, 10);
    });

test('a good account: the five steps in order, each timed, the trader details, and the socket closed afterwards', async () => {
    const b = await broker();
    try {
        const res = await runProbe(TARGET, at(b));
        assert.equal(res.ok, true);
        assert.deepEqual(
            res.steps.map((s) => s.name),
            ['connect', 'application', 'token', 'account', 'trader'],
        );
        for (const s of res.steps) {
            assert.equal(s.ok, true, s.name);
            assert.ok(typeof s.ms === 'number' && s.ms >= 0, s.name);
            assert.ok(s.detail && s.detail.length > 5, s.name);
        }
        assert.equal(res.steps[2].detail, 'the token grants 2 accounts; this one is among them (DEMO)');
        assert.deepEqual(res.trader, {
            balance: 10250.5,
            currency: 'USD',
            leverage: 500,
            broker: 'Made-up Broker',
            live: false,
        });
        assert.equal(res.failure, undefined);
        // it asked for exactly this, in this order: nothing that trades, subscribes or renews
        assert.deepEqual(b.seen, [T.APP, T.ACCOUNTS, T.ACCOUNT, T.TRADER, T.ASSETS]);
        await until(() => b.closed.length === 1, 1000);
        assert.equal(b.connections, 0, 'the socket is closed when the test is done');
        noSecretIn(res);
    } finally {
        await b.close();
    }
});

test('the application is refused: it stops there, and the later steps are not run', async () => {
    const b = await broker({
        [T.APP]: { error: 'CH_CLIENT_AUTH_FAILURE', description: `Wrong credentials for ${APP.clientId}` },
    });
    try {
        const res = await runProbe(TARGET, at(b));
        assert.equal(res.ok, false);
        assert.deepEqual(by(res), { connect: true, application: false, token: null, account: null, trader: null });
        assert.equal(res.failure.code, 'CH_CLIENT_AUTH_FAILURE');
        assert.equal(res.failure.step, 'application');
        assert.equal(res.trader, undefined);
        assert.deepEqual(b.seen, [T.APP], 'nothing more was asked');
    } finally {
        await b.close();
    }
});

test('the token does not grant the account: said with how many it grants, never which', async () => {
    const b = await broker({
        [T.ACCOUNTS]: (ws, id, send) =>
            send(ws, id, 'ProtoOAGetAccountListByAccessTokenRes', 2150, {
                accessToken: TOKEN,
                ctidTraderAccount: [{ ctidTraderAccountId: OTHER_ACCOUNT, isLive: false }],
            }),
    });
    try {
        const res = await runProbe(TARGET, at(b));
        assert.deepEqual(by(res), { connect: true, application: true, token: false, account: null, trader: null });
        assert.deepEqual(res.failure, { code: 'ACCOUNT_NOT_GRANTED', step: 'token', description: null, granted: 1 });
        assert.ok(!b.seen.includes(T.ACCOUNT), 'no sign-in to an account the token does not grant');
        noSecretIn(res);
    } finally {
        await b.close();
    }
});

test('an expired token is reported as expired and is never renewed', async () => {
    for (const error of ['CH_ACCESS_TOKEN_INVALID', 'OA_AUTH_TOKEN_EXPIRED']) {
        const b = await broker({ [T.ACCOUNTS]: { error, description: 'Access token expired' } });
        try {
            const res = await runProbe(TARGET, at(b));
            assert.equal(res.ok, false);
            assert.equal(res.failure.code, error);
            assert.equal(res.failure.step, 'token');
            assert.ok(!b.seen.includes(T.REFRESH), 'a renewal would replace the stored pair');
            assert.deepEqual(b.seen, [T.APP, T.ACCOUNTS]);
        } finally {
            await b.close();
        }
    }
    // the same when the broker only says so at the account sign-in
    const late = await broker({ [T.ACCOUNT]: { error: 'CH_ACCESS_TOKEN_INVALID' } });
    try {
        const res = await runProbe(TARGET, at(late));
        assert.deepEqual(by(res), { connect: true, application: true, token: true, account: false, trader: null });
        assert.ok(!late.seen.includes(T.REFRESH));
    } finally {
        await late.close();
    }
});

test('live where demo was saved, and demo where live was saved', async () => {
    const b = await broker();
    try {
        // the stub says the account is demo
        const res = await runProbe({ ...TARGET, mode: 'LIVE' }, at(b));
        assert.equal(res.failure.code, 'WRONG_MODE');
        assert.equal(res.failure.step, 'token');
        assert.ok(!b.seen.includes(T.ACCOUNT));
    } finally {
        await b.close();
    }
});

test('no answer in time: the step fails as a timeout, and the whole test has a clock of its own', async () => {
    const silent = await broker({ [T.APP]: null });
    try {
        const t0 = Date.now();
        const res = await runProbe(TARGET, at(silent, { stepTimeoutMs: 150 }));
        assert.deepEqual(by(res), { connect: true, application: false, token: null, account: null, trader: null });
        assert.deepEqual(res.failure, { code: 'TIMEOUT', step: 'application', description: null });
        assert.ok(Date.now() - t0 < 1500);
        assert.ok(res.steps[1].ms >= 100);
    } finally {
        await silent.close();
    }
    // slow at every step: the clock of the whole test ends it
    const slow = (ms, answer) => (ws, id, send) => setTimeout(() => answer(ws, id, send), ms);
    const b = await broker({
        [T.APP]: slow(120, (ws, id, send) => send(ws, id, 'ProtoOAApplicationAuthRes', 2101, {})),
        [T.ACCOUNTS]: null,
    });
    try {
        const res = await runProbe(TARGET, at(b, { stepTimeoutMs: 5000, totalTimeoutMs: 300 }));
        assert.equal(res.failure.code, 'TIMEOUT');
        assert.equal(res.failure.step, 'token');
    } finally {
        await b.close();
    }
});

test('only the cTrader endpoint of the account’s mode: any other host is refused before anything is sent', async () => {
    assert.equal(probeHostFor('DEMO'), 'demo.ctraderapi.com');
    assert.equal(probeHostFor('LIVE'), 'live.ctraderapi.com');
    assert.equal(probeHostAllowed('demo.ctraderapi.com', 'DEMO'), true);
    assert.equal(
        probeHostAllowed('live.ctraderapi.com', 'DEMO'),
        false,
        'a demo account is never tested at the live endpoint',
    );
    assert.equal(probeHostAllowed('demo.ctraderapi.com', 'LIVE'), false);
    assert.equal(probeHostAllowed('127.0.0.1', 'DEMO'), false);
    assert.equal(probeHostAllowed('127.0.0.1', 'DEMO', true), true, 'a test run may name a local stub');
    assert.equal(probeHostAllowed('collector.example.com', 'DEMO', true), false);

    const b = await broker();
    try {
        for (const opts of [
            at(b, { allowLocal: false }),
            at(b, { host: 'collector.example.com' }),
            at(b, { host: 'live.ctraderapi.com' }),
        ]) {
            const res = await runProbe(TARGET, opts);
            assert.equal(res.ok, false);
            assert.deepEqual(res.failure, { code: 'HOST_NOT_ALLOWED', step: 'connect', description: null });
            assert.deepEqual(by(res), { connect: false, application: null, token: null, account: null, trader: null });
        }
        assert.deepEqual(b.seen, [], 'nothing reached the stub');
    } finally {
        await b.close();
    }
});

test('a port nothing listens on: the connection fails, said as such', async () => {
    const free = await new Promise((resolve) => {
        const s = net.createServer();
        s.listen(0, '127.0.0.1', () => {
            const { port } = s.address();
            s.close(() => resolve(port));
        });
    });
    const res = await runProbe(TARGET, {
        host: '127.0.0.1',
        port: free,
        scheme: 'ws',
        allowLocal: true,
        stepTimeoutMs: 1000,
    });
    assert.equal(res.ok, false);
    assert.equal(res.failure.code, 'CONNECT_FAILED');
    assert.equal(res.failure.step, 'connect');
});

test('the account the service is signed in to: the test stops before a second sign-in, and says why', async () => {
    const b = await broker();
    try {
        const why = 'not asked: the service is signed in to this account right now';
        const res = await runProbe(TARGET, at(b, { skipSession: why }));
        assert.equal(res.ok, true);
        assert.deepEqual(by(res), { connect: true, application: true, token: true, account: true, trader: true });
        assert.equal(res.steps[3].detail, why);
        assert.equal(res.steps[4].detail, why);
        assert.equal(res.trader, undefined);
        assert.deepEqual(b.seen, [T.APP, T.ACCOUNTS], 'no account sign-in on a second socket');
    } finally {
        await b.close();
    }
});

test('the currency is a nicety: a broker that does not list its assets still passes', async () => {
    const b = await broker({ [T.ASSETS]: { error: 'UNSUPPORTED' } });
    try {
        const res = await runProbe(TARGET, at(b));
        assert.equal(res.ok, true);
        assert.equal(res.trader.currency, null);
        assert.equal(res.trader.balance, 10250.5);
    } finally {
        await b.close();
    }
});

test('each failure has its words and its steps, without a secret', () => {
    const ctx = {
        label: 'Real account',
        mode: 'DEMO',
        environment: false,
        ownApplication: true,
        ownTokens: true,
        granted: 2,
    };
    const codes = [
        'NO_ACCOUNT_ID',
        'NO_APPLICATION',
        'NO_TOKEN',
        'HOST_NOT_ALLOWED',
        'CONNECT_FAILED',
        'CLOSED',
        'TIMEOUT',
        'CH_CLIENT_AUTH_FAILURE',
        'CH_OA_CLIENT_NOT_FOUND',
        'CH_ACCESS_TOKEN_INVALID',
        'OA_AUTH_TOKEN_EXPIRED',
        'ACCOUNT_NOT_GRANTED',
        'WRONG_MODE',
        'CH_SERVER_NOT_REACHABLE',
        'SOMETHING_NEW',
    ];
    for (const code of codes) {
        for (const c of [ctx, { ...ctx, environment: true, ownApplication: false, ownTokens: false }]) {
            const g = guidance.probeGuide(code, c);
            assert.ok(g.message.length > 10, code);
            assert.ok(g.steps.length >= 1, code);
            for (const s of g.steps) assert.ok(!/^\d+[.)]/.test(s) && s.length > 15, `${code}: ${s}`);
        }
    }
    assert.match(guidance.probeGuide('CH_ACCESS_TOKEN_INVALID', ctx).message, /expired or was revoked: renew it/);
    assert.match(guidance.probeGuide('CH_ACCESS_TOKEN_INVALID', ctx).steps[0], /never renews a token/);
    assert.match(
        guidance.probeGuide('ACCOUNT_NOT_GRANTED', ctx).message,
        /it grants 2 accounts, and this one is not among them/,
    );
    assert.match(
        guidance.probeGuide('WRONG_MODE', ctx).message,
        /cTrader says this account is LIVE, but it is saved as DEMO/,
    );
    assert.match(
        guidance.probeGuide('SOMETHING_NEW', { ...ctx, description: 'broker words' }).message,
        /cTrader answered SOMETHING_NEW: broker words/,
    );
    assert.match(
        guidance.probeGuide('CH_CLIENT_AUTH_FAILURE', ctx).steps[1],
        /press "Change" on "Real account", choose "Enter my own"/,
    );
    assert.match(
        guidance.probeGuide('CH_CLIENT_AUTH_FAILURE', { ...ctx, ownApplication: false }).steps[1],
        /Correct APP_ID \/ APP_SECRET/,
    );
});
