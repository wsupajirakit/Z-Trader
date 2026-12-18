/**
 * A cTrader account saved in the app: the parts that sign in and keep its tokens.
 *
 * Until 18 Dec 2026 the service could only sign in with the account its environment describes. An
 * account can now be saved in the app and selected there. What is proven here, without a database
 * and without a network:
 *
 *  - the tokens are sealed (AES-256-GCM, key derived from API_KEY): another key, another record or
 *    a changed byte does not open them, and the sealed text holds nothing of the plain one
 *  - which account a start signs in with: nothing selected = the environment, exactly as before; a
 *    selection that cannot be honoured blocks the sign-in and never falls back to another account
 *  - CtraderService signs in with the saved account's own id, mode and token; a LIVE account goes to
 *    the live endpoint and nowhere else; a held sign-in stays out until it is released
 *  - the tokens of a saved account renew into its record, never into the file of the environment,
 *    and no token reaches a log line or an event
 *
 * The broker is a local stub (plain ws on 127.0.0.1); the token endpoint is replaced; global fetch throws.
 * Uses dist/ and proto/: npm run build:api && node --test test/ctrader-accounts.test.js
 */
const { test, after } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { WebSocketServer } = require('ws');
const protobuf = require('protobufjs');

const ROOT = path.join(__dirname, '..');
const DIST = path.join(ROOT, 'dist');
const { deriveAccountKey, sealSecret, openSecret, SecretUnreadable } = require(
    path.join(DIST, 'ctrader/account-secrets'),
);
const { CtraderIdentityService } = require(path.join(DIST, 'ctrader/ctrader-identity.service'));
const { CtraderService } = require(path.join(DIST, 'ctrader/ctrader.service'));
const { CtraderTokenService, CTRADER_TOKEN_EVENT } = require(path.join(DIST, 'ctrader/ctrader-token.service'));

globalThis.fetch = () => {
    throw new Error('network is off in this test');
};

// made-up values, with characters that change under URL encoding
const API_KEY = 'unit-test-api-key-0123456789abcdef0123456789';
const ENV = { access: 'env-access/AAAA+1111=', refresh: 'env-refresh/BBBB+2222=' };
const OWN = { access: 'own-access/CCCC+3333=', refresh: 'own-refresh/DDDD+4444=' };
const NEXT = { access: 'next-access/EEEE+5555=', refresh: 'next-refresh/FFFF+6666=' };
const APP_SECRET = 'app-secret/GGGG+7777=';
const EVERY_SECRET = [ENV.access, ENV.refresh, OWN.access, OWN.refresh, NEXT.access, NEXT.refresh, APP_SECRET, API_KEY];
const RECORD = '64b000000000000000000001';

const dirs = [];
after(() => {
    for (const d of dirs) fs.rmSync(d, { recursive: true, force: true });
});
const tempDir = () => {
    const d = fs.mkdtempSync(path.join(os.tmpdir(), 'zt-accounts-'));
    dirs.push(d);
    return d;
};
const config = (cfg) => ({ get: (k, d) => (cfg[k] !== undefined ? cfg[k] : d) });
const until = (fn, ms, what) =>
    new Promise((resolve, reject) => {
        const t0 = Date.now();
        const i = setInterval(() => {
            if (fn()) {
                clearInterval(i);
                resolve();
            } else if (Date.now() - t0 > ms) {
                clearInterval(i);
                reject(new Error(`timed out waiting for ${what}`));
            }
        }, 20);
    });
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// ---- the seal ----

test('a sealed token opens with the same key and record only, and holds nothing of the plain text', () => {
    const key = deriveAccountKey(API_KEY);
    const sealed = sealSecret(OWN.access, key, `${RECORD}:access`);
    assert.equal(openSecret(sealed, key, `${RECORD}:access`), OWN.access);
    assert.ok(
        !sealed.includes(OWN.access) && !sealed.includes('own-access'),
        'the plain text is not in the sealed one',
    );
    assert.notEqual(sealSecret(OWN.access, key, `${RECORD}:access`), sealed, 'a fresh nonce every time');

    // another API_KEY, another record, the other field, one changed byte: none opens
    const other = deriveAccountKey(`${API_KEY}-changed`);
    assert.throws(() => openSecret(sealed, other, `${RECORD}:access`), SecretUnreadable);
    assert.throws(() => openSecret(sealed, key, '64b000000000000000000002:access'), SecretUnreadable);
    assert.throws(() => openSecret(sealed, key, `${RECORD}:refresh`), SecretUnreadable);
    const parts = sealed.split(':');
    const body = Buffer.from(parts[3], 'base64');
    body[0] ^= 1;
    assert.throws(
        () => openSecret([...parts.slice(0, 3), body.toString('base64')].join(':'), key, `${RECORD}:access`),
        SecretUnreadable,
    );
    assert.throws(() => openSecret('plainly-not-sealed', key, `${RECORD}:access`), SecretUnreadable);
    // the failure never describes the key or the value
    try {
        openSecret(sealed, other, `${RECORD}:access`);
    } catch (e) {
        for (const s of EVERY_SECRET) assert.ok(!String(e.message).includes(s));
    }
});

test('the key needs the full API_KEY: a missing or short one is refused', () => {
    assert.throws(() => deriveAccountKey(''), /API_KEY/);
    assert.throws(() => deriveAccountKey('short'), /API_KEY/);
    assert.equal(deriveAccountKey(API_KEY).length, 32);
});

// ---- which account a start signs in with ----

/** an identity service over stand-ins for the two collections */
function identityOf({ selection = null, accounts = {}, env = {}, failRead = null } = {}) {
    const lines = [];
    const writes = [];
    const q = (value) => ({ select: () => q(value), lean: () => q(value), exec: async () => value });
    const cfg = { API_KEY, CTRADER_ACCOUNT_MODE: 'DEMO', DEMO_ACCOUNT_ID: '111', ...env };
    const svc = new CtraderIdentityService(
        config(cfg),
        {
            findById: (id) => q(accounts[String(id)] ?? null),
            updateOne: (filter, update) => ({
                exec: async () => {
                    writes.push({ filter, update });
                    return { matchedCount: accounts[String(filter._id)] ? 1 : 0 };
                },
            }),
        },
        {
            findById: () => {
                if (failRead) return { lean: () => ({ exec: async () => Promise.reject(failRead) }) };
                return q(selection ? { _id: 'active', account: selection } : null);
            },
        },
    );
    const say = (level) => (m) => lines.push(`${level} ${String(m)}`);
    svc.logger = { log: say('log'), warn: say('warn'), error: say('error'), debug: say('debug') };
    return { svc, lines, writes, cfg };
}
const record = (over = {}) => {
    const key = deriveAccountKey(API_KEY);
    return {
        _id: RECORD,
        label: 'Second demo',
        mode: 'DEMO',
        accountId: 777,
        tokens: 'own',
        accessTokenSealed: sealSecret(OWN.access, key, `${RECORD}:access`),
        refreshTokenSealed: sealSecret(OWN.refresh, key, `${RECORD}:refresh`),
        expiresAt: null,
        refreshedAt: null,
        ...over,
    };
};

test('nothing selected in the app: the account of the environment, with no key on its state and no new log line', async () => {
    const h = identityOf();
    await h.svc.ready();
    assert.equal(h.svc.saved, null);
    assert.equal(h.svc.blocked, null);
    assert.equal(h.svc.scope, null);
    assert.equal(h.svc.ownTokens, false);
    assert.equal(h.svc.ownPair(), null);
    assert.deepEqual(h.svc.environment(), { mode: 'DEMO', accountId: 111 });
    assert.deepEqual(h.lines, [], 'a start with nothing saved logs what it logged before: nothing here');
});

test('a saved account is selected: its id, mode and own tokens, and its state is keyed by mode and id', async () => {
    const h = identityOf({ selection: RECORD, accounts: { [RECORD]: record() } });
    await h.svc.ready();
    assert.deepEqual(h.svc.saved, {
        id: RECORD,
        label: 'Second demo',
        mode: 'DEMO',
        accountId: 777,
        tokens: 'own',
        // a record without an application of its own: the server's, as before one could be entered
        application: 'server',
    });
    assert.equal(h.svc.ownApplication(), null);
    assert.equal(h.svc.blocked, null);
    assert.equal(h.svc.scope, 'DEMO:777');
    assert.deepEqual(h.svc.ownPair(), {
        accessToken: OWN.access,
        refreshToken: OWN.refresh,
        expiresAt: null,
        refreshedAt: null,
    });
    assert.ok(h.lines.some((l) => /cTrader account from the app: "Second demo" \(DEMO, account 777/.test(l)));
    for (const l of h.lines) for (const s of EVERY_SECRET) assert.ok(!l.includes(s), l);
});

test('a saved LIVE account with the same id as a demo one has its own key', async () => {
    const h = identityOf({ selection: RECORD, accounts: { [RECORD]: record({ mode: 'LIVE', accountId: 111 }) } });
    await h.svc.ready();
    assert.equal(h.svc.scope, 'LIVE:111', 'DEMO 111 of the environment and LIVE 111 are two accounts');
});

test('a saved copy of the account of the environment shares its state: it is the same account at the broker', async () => {
    const h = identityOf({
        selection: RECORD,
        accounts: {
            [RECORD]: record({ accountId: 111, tokens: 'server', accessTokenSealed: null, refreshTokenSealed: null }),
        },
    });
    await h.svc.ready();
    assert.equal(h.svc.saved.accountId, 111);
    assert.equal(h.svc.scope, null);
    assert.equal(h.svc.ownTokens, false, "it signs in with the server's tokens");
    assert.equal(h.svc.ownPair(), null);
});

test('the selected record is gone: the sign-in is blocked, never the account of the environment instead', async () => {
    const h = identityOf({ selection: RECORD, accounts: {} });
    await h.svc.ready();
    assert.match(h.svc.blocked, /no longer exists/);
    assert.equal(h.svc.saved, null);
    assert.equal(h.svc.scope, 'unresolved', 'no state of any account is read or written');
    assert.ok(h.lines.some((l) => /^error Not signing in to cTrader/.test(l)));
});

test('tokens sealed under another API_KEY: blocked, with the account still named and no key material in the reason', async () => {
    const other = deriveAccountKey(`${API_KEY}-rotated`);
    const h = identityOf({
        selection: RECORD,
        accounts: { [RECORD]: record({ accessTokenSealed: sealSecret(OWN.access, other, `${RECORD}:access`) }) },
    });
    await h.svc.ready();
    assert.match(h.svc.blocked, /"Second demo" cannot be read/);
    assert.equal(h.svc.saved.label, 'Second demo');
    assert.equal(h.svc.ownPair(), null);
    assert.equal(h.svc.scope, 'DEMO:777');
    for (const l of [...h.lines, h.svc.blocked]) for (const s of EVERY_SECRET) assert.ok(!l.includes(s), l);
});

test('the selection cannot be read from the database: blocked, and the driver message stays out of what the app shows', async () => {
    const h = identityOf({ failRead: new Error('connect ECONNREFUSED db.internal.example:27017') });
    h.svc.retryDelaysMs = [0, 0];
    await h.svc.ready();
    assert.match(h.svc.blocked, /could not be read from the database/);
    assert.equal(
        h.lines.filter((l) => l.startsWith('warn') && /trying again/.test(l)).length,
        2,
        'asked three times before giving up',
    );
    assert.ok(!h.svc.blocked.includes('db.internal.example'), 'the host of the database is in the log only');
    assert.ok(h.lines.some((l) => l.includes('db.internal.example')));
    assert.equal(h.svc.scope, 'unresolved');
});

test('a database that answers late at start-up: read again, and the account of the environment signs in as before', async () => {
    const h = identityOf({});
    let calls = 0;
    const real = h.svc.selection.findById;
    h.svc.selection.findById = (...a) => {
        calls++;
        if (calls < 3) return { lean: () => ({ exec: async () => Promise.reject(new Error('not connected yet')) }) };
        return real(...a);
    };
    h.svc.retryDelaysMs = [0, 0, 0];
    await h.svc.ready();
    assert.equal(calls, 3);
    assert.equal(h.svc.blocked, null, 'not blocked: the environment account signs in');
    assert.equal(h.svc.saved, null);
    assert.equal(h.svc.scope, null);
    // the defaults wait about half a minute in all before giving up
    assert.equal(
        new h.svc.constructor(h.svc.config, {}, {}).retryDelaysMs.reduce((a, b) => a + b, 0),
        32_000,
    );
});

test('a renewed pair goes onto the record sealed: the stored values open to the new tokens and hold no plain text', async () => {
    const h = identityOf({ selection: RECORD, accounts: { [RECORD]: record() } });
    await h.svc.ready();
    await h.svc.savePair({
        accessToken: NEXT.access,
        refreshToken: NEXT.refresh,
        expiresAt: '2027-01-17T00:00:00.000Z',
        refreshedAt: '2026-12-18T00:00:00.000Z',
    });
    assert.equal(h.writes.length, 1);
    const set = h.writes[0].update.$set;
    assert.ok(!JSON.stringify(set).includes('next-'), 'nothing of the tokens in what is written');
    assert.equal(h.svc.open(RECORD, 'access', set.accessTokenSealed), NEXT.access);
    assert.equal(h.svc.open(RECORD, 'refresh', set.refreshTokenSealed), NEXT.refresh);
    assert.equal(set.expiresAt.toISOString(), '2027-01-17T00:00:00.000Z');
    // memory changes only when told: the token service persists first, then uses
    assert.equal(h.svc.ownPair().accessToken, OWN.access);
    h.svc.usePair({ accessToken: NEXT.access, refreshToken: NEXT.refresh, expiresAt: null, refreshedAt: null });
    assert.equal(h.svc.ownPair().accessToken, NEXT.access);
});

// ---- the sign-in ----

const APP_AUTH_REQ = 2100;
const APP_AUTH_RES = 2101;
const ACCOUNT_AUTH_REQ = 2102;
const ACCOUNT_AUTH_RES = 2103;

let root;
async function loadRoot() {
    if (root) return root;
    root = new protobuf.Root();
    for (const f of ['OpenApiCommonMessages.proto', 'OpenApiCommonModelMessages.proto', 'OpenApiMessages.proto']) {
        await root.load(path.join(ROOT, 'proto', f), { keepCase: true });
    }
    return root;
}
const frame = (name, payloadType, payload) => {
    const T = root.lookupType(name);
    const PM = root.lookupType('ProtoMessage');
    return PM.encode(PM.create({ payloadType, payload: T.encode(T.create(payload)).finish() })).finish();
};

/** a broker that authorizes every sign-in and remembers which account and token each one showed */
async function broker() {
    await loadRoot();
    const wss = new WebSocketServer({ port: 0, host: '127.0.0.1' });
    await new Promise((r) => wss.once('listening', r));
    const shown = [];
    /** the application each connection signed in under */
    const apps = [];
    let connections = 0;
    wss.on('connection', (ws) => {
        connections++;
        ws.on('message', (buf) => {
            const m = root.lookupType('ProtoMessage').decode(buf);
            if (m.payloadType === APP_AUTH_REQ) {
                const req = root.lookupType('ProtoOAApplicationAuthReq').decode(m.payload);
                apps.push({ clientId: req.clientId, clientSecret: req.clientSecret });
                ws.send(frame('ProtoOAApplicationAuthRes', APP_AUTH_RES, {}));
            }
            if (m.payloadType === ACCOUNT_AUTH_REQ) {
                const req = root.lookupType('ProtoOAAccountAuthReq').decode(m.payload);
                shown.push({ account: Number(req.ctidTraderAccountId), token: req.accessToken });
                ws.send(
                    frame('ProtoOAAccountAuthRes', ACCOUNT_AUTH_RES, { ctidTraderAccountId: req.ctidTraderAccountId }),
                );
            }
        });
    });
    return {
        shown,
        apps,
        get connections() {
            return connections;
        },
        port: wss.address().port,
        close: () =>
            new Promise((r) => {
                for (const c of wss.clients) c.terminate();
                wss.close(() => r());
            }),
    };
}

/** what CtraderService asks of the identity, without a database */
const identityStub = (saved, { blocked = null, scope = null, application = undefined } = {}) => ({
    ready: async () => {},
    saved,
    blocked,
    scope,
    environment: () => ({ mode: 'DEMO', accountId: 111 }),
    // `application` given = the account's own Open API application; an identity without the method
    // at all (as before an application could be entered) is the server's
    ...(application === undefined ? {} : { ownApplication: () => application }),
});

function ctrader(port, { identity, token = ENV.access, env = {} } = {}) {
    const cfg = {
        NODE_ENV: 'test',
        CTRADER_HOST: '127.0.0.1',
        CTRADER_PORT: port,
        CTRADER_ACCOUNT_MODE: 'DEMO',
        APP_ID: 'app-id',
        APP_SECRET,
        DEMO_ACCOUNT_ID: '111',
        LIVE_ACCOUNT_ID: '222',
        CTRADER_AUTH_TIMEOUT_MS: '5000',
        CTRADER_RECONNECT_BASE_MS: '50',
        ...env,
    };
    for (const k of Object.keys(cfg)) if (cfg[k] === undefined) delete cfg[k];
    const tokens = { accessToken: token, renewAfterRejectedSignIn: async () => false };
    const svc = identity
        ? new CtraderService(config(cfg), { emit() {} }, tokens, identity)
        : new CtraderService(config(cfg), { emit() {} }, tokens);
    const lines = [];
    const say = (m) => lines.push(String(m));
    svc.logger = { log: say, warn: say, debug() {}, error: say };
    return { svc, lines };
}

const SAVED_DEMO = { id: RECORD, label: 'Second demo', mode: 'DEMO', accountId: 777, tokens: 'own' };
const SAVED_LIVE = { id: RECORD, label: 'Real account', mode: 'LIVE', accountId: 888, tokens: 'own' };

test('a saved account signs in with its own account id and token, not with the ones of the environment', async () => {
    const b = await broker();
    const { svc, lines } = ctrader(b.port, {
        identity: identityStub(SAVED_DEMO, { scope: 'DEMO:777' }),
        token: OWN.access,
    });
    try {
        await svc.onModuleInit();
        await until(() => svc.isAuthorized, 3000, 'the sign-in');
        assert.deepEqual(b.shown, [{ account: 777, token: OWN.access }]);
        assert.equal(svc.activeAccountId, 777);
        assert.equal(svc.accountMode, 'DEMO');
        assert.equal(svc.accountScope, 'DEMO:777');
        assert.deepEqual(svc.accountStatus(), {
            source: 'app',
            label: 'Second demo',
            mode: 'DEMO',
            accountId: 777,
            authorized: true,
            held: null,
            steps: [],
        });
        for (const l of lines) for (const s of EVERY_SECRET) assert.ok(!l.includes(s), l);
    } finally {
        svc.onModuleDestroy();
        await b.close();
    }
});

test('without a saved account the sign-in is the one of the environment, with or without the identity', async () => {
    for (const identity of [undefined, identityStub(null)]) {
        const b = await broker();
        const { svc, lines } = ctrader(b.port, { identity });
        try {
            await svc.onModuleInit();
            await until(() => svc.isAuthorized, 3000, 'the sign-in');
            assert.deepEqual(b.shown, [{ account: 111, token: ENV.access }]);
            assert.equal(svc.accountMode, 'DEMO');
            assert.equal(svc.accountScope, null);
            assert.equal(svc.accountStatus().source, 'environment');
            // the lines of a sign-in, word for word as before accounts could be saved
            assert.deepEqual(
                lines.filter((l) => !/^Protobuf/.test(l)),
                [
                    `[MODE: DEMO] Connecting to cTrader at ws://127.0.0.1:${b.port}`,
                    'WebSocket Connected to cTrader',
                    'Application authenticated. Authorizing account...',
                    'Sending authorization request for DEMO account: 111',
                    'Account 111 authorized successfully',
                ],
            );
        } finally {
            svc.onModuleDestroy();
            await b.close();
        }
    }
});

test('where a sign-in goes: a saved account to the endpoint of its own mode, whatever CTRADER_HOST says', () => {
    const at = (identity, env) => ctrader(5035, { identity, env: { CTRADER_PORT: undefined, ...env } }).svc.endpoint();
    // production: nothing typed in the app, and no CTRADER_HOST, moves a saved account's credentials elsewhere
    const prod = { NODE_ENV: 'production', CTRADER_HOST: undefined };
    assert.deepEqual(at(identityStub(SAVED_LIVE), prod), {
        mode: 'LIVE',
        host: 'live.ctraderapi.com',
        port: 5035,
        scheme: 'wss',
    });
    assert.deepEqual(at(identityStub(SAVED_DEMO), prod), {
        mode: 'DEMO',
        host: 'demo.ctraderapi.com',
        port: 5035,
        scheme: 'wss',
    });
    assert.equal(
        at(identityStub(SAVED_DEMO), { NODE_ENV: 'production', CTRADER_HOST: 'live.ctraderapi.com' }).host,
        'demo.ctraderapi.com',
    );
    assert.equal(
        at(identityStub(SAVED_LIVE), { NODE_ENV: 'production', CTRADER_HOST: 'demo.ctraderapi.com' }).host,
        'live.ctraderapi.com',
    );
    // a saved LIVE account while the environment says DEMO: the saved one decides
    assert.equal(at(identityStub(SAVED_LIVE), { ...prod, CTRADER_ACCOUNT_MODE: 'DEMO' }).mode, 'LIVE');
    // the account of the environment: as before (mode from the environment, CTRADER_HOST honoured)
    assert.deepEqual(at(identityStub(null), prod), {
        mode: 'DEMO',
        host: 'demo.ctraderapi.com',
        port: 5035,
        scheme: 'wss',
    });
    assert.equal(at(undefined, { ...prod, CTRADER_ACCOUNT_MODE: 'LIVE' }).host, 'live.ctraderapi.com');
    assert.equal(at(undefined, { NODE_ENV: 'test', CTRADER_HOST: '127.0.0.1' }).scheme, 'ws');
    // a test run: only to the stub it names, and nowhere without one
    assert.equal(at(identityStub(SAVED_LIVE), { NODE_ENV: 'test', CTRADER_HOST: '127.0.0.1' }).host, '127.0.0.1');
    assert.equal(at(identityStub(SAVED_LIVE), { NODE_ENV: 'test', CTRADER_HOST: undefined }), null);
});

test('a test run that names no stub never connects a saved account', async () => {
    const { svc, lines } = ctrader(9, { identity: identityStub(SAVED_LIVE), env: { CTRADER_HOST: undefined } });
    try {
        await svc.onModuleInit();
        assert.match(svc.signInHeld, /CTRADER_HOST/);
        assert.ok(!lines.some((l) => /Connecting to cTrader/.test(l)));
    } finally {
        svc.onModuleDestroy();
    }
});

test('a selection that cannot be honoured: no connection at all, and the reason is in the status', async () => {
    const b = await broker();
    const { svc } = ctrader(b.port, {
        identity: identityStub(null, { blocked: 'the cTrader account selected in the app no longer exists' }),
    });
    try {
        await svc.onModuleInit();
        await sleep(300);
        assert.equal(b.connections, 0);
        assert.equal(svc.isAuthorized, false);
        assert.match(svc.signInHeld, /no longer exists/);
        assert.match(svc.accountStatus().held, /no longer exists/);
        svc.releaseSignIn();
        await sleep(200);
        assert.equal(b.connections, 0, 'only a restart reads the selection again');
    } finally {
        svc.onModuleDestroy();
        await b.close();
    }
});

test('a held sign-in drops the session and stays out; released, it signs in again as the same account', async () => {
    const b = await broker();
    const { svc, lines } = ctrader(b.port, { identity: identityStub(null) });
    try {
        await svc.onModuleInit();
        await until(() => svc.isAuthorized, 3000, 'the sign-in');
        svc.holdSignIn(
            'the cTrader account "Real account" (LIVE) was selected in the app: restart the service to sign in with it',
        );
        assert.equal(svc.isAuthorized, false, 'signed out at once');
        await until(() => !svc.connected, 2000, 'the socket to close');
        // the reconnect ladder starts at 50 ms here: well past several of its steps
        await sleep(600);
        assert.equal(b.connections, 1, 'nothing reconnects while held');
        assert.equal(svc.isAuthorized, false);
        assert.match(svc.signInHeld, /restart the service/);
        assert.ok(lines.some((l) => /Not reconnecting: signed out/.test(l)));
        await assert.rejects(svc.request('ProtoOAReconcileReq', {}), /not connected/);

        svc.releaseSignIn();
        await until(() => svc.isAuthorized, 3000, 'the sign-in after the release');
        assert.equal(b.connections, 2);
        assert.equal(svc.signInHeld, null);
        assert.deepEqual(
            b.shown.map((s) => s.account),
            [111, 111],
        );
    } finally {
        svc.onModuleDestroy();
        await b.close();
    }
});

// ---- the tokens of a saved account ----

const granted = (pair) => ({
    status: 200,
    text: async () =>
        JSON.stringify({
            accessToken: pair.access,
            refreshToken: pair.refresh,
            expiresIn: 2_628_000,
            tokenType: 'bearer',
            errorCode: null,
        }),
});

/** a token service whose running account is `saved` (null = the environment), over a temp directory */
function tokenHarness({
    saved = SAVED_DEMO,
    pair = { accessToken: OWN.access, refreshToken: OWN.refresh, expiresAt: null, refreshedAt: null },
    answers = [],
    failSave = 0,
    store,
    application = undefined,
} = {}) {
    const dir = tempDir();
    const file = path.join(dir, 'ctrader-token.json');
    if (store) fs.writeFileSync(file, JSON.stringify(store), { mode: 0o600 });
    const cfg = {
        APP_ID: 'app-id',
        APP_SECRET,
        ACCESS_TOKEN: ENV.access,
        REFRESH_TOKEN: ENV.refresh,
        GOLD_SETTINGS_FILE: path.join(dir, 'runtime-settings.json'),
    };
    const own = !!saved && saved.tokens === 'own';
    const savedPairs = [];
    const order = [];
    const identity = {
        ready: async () => {},
        blocked: null,
        saved,
        ownTokens: own,
        ownPair: () => (own ? pair : null),
        usePair: (p) => {
            order.push('use');
            pair = {
                accessToken: p.accessToken,
                refreshToken: p.refreshToken,
                expiresAt: p.expiresAt,
                refreshedAt: p.refreshedAt,
            };
        },
        assertWritable: async () => {
            order.push('probe');
        },
        savePair: async (p) => {
            order.push('save');
            if (failSave-- > 0) throw new Error('database write failed');
            savedPairs.push({ ...p });
        },
        ...(application === undefined ? {} : { ownApplication: () => application }),
    };
    const events = [];
    const lines = [];
    const calls = [];
    const svc = new CtraderTokenService(
        config(cfg),
        { emit: (name, e) => (events.push({ name, ...e }), true) },
        identity,
    );
    const say = (level) => (m) => lines.push(`${level} ${String(m)}`);
    svc.logger = { log: say('log'), warn: say('warn'), error: say('error'), debug: say('debug') };
    svc.now = () => Date.parse('2026-12-18T10:00:00.000Z');
    svc.http = async (url, init) => {
        order.push('exchange');
        calls.push({ url: new URL(url), init });
        const a = answers.shift();
        if (a === undefined) throw new Error('the test queued no answer for this call');
        if (a instanceof Error) throw a;
        return a;
    };
    return { svc, dir, file, events, lines, calls, savedPairs, order, identity };
}
const sent = (call) => Object.fromEntries(new URLSearchParams(call.init.body));
const noSecretIn = (h) => {
    for (const l of [...h.lines, ...h.events.map((e) => JSON.stringify(e))])
        for (const s of EVERY_SECRET) assert.ok(!l.includes(s), l);
};

test("a saved account's token is the one on its record, not ACCESS_TOKEN and not the store file", async () => {
    const h = tokenHarness({
        store: {
            accessToken: 'file-access-token',
            refreshToken: 'file-refresh-token',
            expiresAt: null,
            refreshedAt: null,
        },
    });
    await h.svc.onModuleInit();
    try {
        assert.equal(h.svc.accessToken, OWN.access);
        assert.deepEqual(h.svc.status(), {
            source: 'account',
            expiresAt: null,
            refreshedAt: null,
            canRefresh: true,
            unsaved: false,
        });
        assert.ok(
            h.lines.some((l) => /cTrader access token from the record of the cTrader account "Second demo"/.test(l)),
            h.lines.join(' | '),
        );
        noSecretIn(h);
    } finally {
        h.svc.onModuleDestroy();
    }
});

test('its renewal exchanges its own refresh token and writes the new pair to its record, then uses it: the file is never touched', async () => {
    const h = tokenHarness({ answers: [granted(NEXT)] });
    assert.equal(await h.svc.renewAfterRejectedSignIn(OWN.access), true);
    assert.deepEqual(h.order, ['probe', 'exchange', 'save', 'use'], 'writable first, saved before used');
    assert.equal(sent(h.calls[0]).refresh_token, OWN.refresh);
    assert.equal(sent(h.calls[0]).client_id, 'app-id', 'the application is the server-wide one');
    assert.equal(h.calls[0].url.href, 'https://openapi.ctrader.com/apps/token');
    assert.equal(h.savedPairs.length, 1);
    assert.equal(h.savedPairs[0].accessToken, NEXT.access);
    assert.equal(h.savedPairs[0].refreshToken, NEXT.refresh);
    assert.equal(h.svc.accessToken, NEXT.access);
    assert.equal(h.svc.status().source, 'account');
    assert.deepEqual(fs.readdirSync(h.dir), [], 'no ctrader-token.json, no probe, no temp file');
    assert.deepEqual(
        h.events.map((e) => [e.name, e.kind, e.reason]),
        [[CTRADER_TOKEN_EVENT, 'refreshed', 'sign-in']],
    );
    assert.match(h.events[0].message, /saved to the record of the cTrader account "Second demo"/);
    noSecretIn(h);
});

test('a renewal that cannot be saved to the record is used from memory and saved again later', async () => {
    const h = tokenHarness({ answers: [granted(NEXT)], failSave: 1 });
    assert.equal(await h.svc.renewAfterRejectedSignIn(OWN.access), true);
    assert.equal(h.svc.accessToken, NEXT.access, 'the old pair is dead at the broker: the new one is used');
    assert.equal(h.svc.status().unsaved, true);
    assert.match(h.events[0].message, /could not be saved to the record of the cTrader account "Second demo"/);
    assert.match(h.events[0].message, /new tokens are entered for the account in the app/);
    assert.ok(!/ACCESS_TOKEN|REFRESH_TOKEN/.test(h.events[0].message), 'the fix is in the app, not in the environment');
    await h.svc.check();
    await sleep(20);
    assert.equal(h.svc.status().unsaved, false);
    assert.equal(h.savedPairs[0].accessToken, NEXT.access);
    h.svc.onModuleDestroy();
    noSecretIn(h);
});

test('a refused renewal of a saved account says to enter new tokens in the app, and changes nothing', async () => {
    const h = tokenHarness({
        answers: [
            {
                status: 400,
                text: async () => JSON.stringify({ errorCode: 'ACCESS_DENIED', description: 'Access denied' }),
            },
        ],
    });
    assert.equal(await h.svc.renewAfterRejectedSignIn(OWN.access), false);
    assert.equal(h.svc.accessToken, OWN.access);
    assert.equal(h.savedPairs.length, 0);
    assert.match(
        h.events[0].message,
        /enter a new access token and refresh token for the account under Settings, cTrader account/,
    );
    assert.ok(!/set a new ACCESS_TOKEN/.test(h.events[0].message));
    noSecretIn(h);
});

test('a saved account without a refresh token cannot renew, and says so in its own words', async () => {
    const h = tokenHarness({ pair: { accessToken: OWN.access, refreshToken: '', expiresAt: null, refreshedAt: null } });
    await h.svc.onModuleInit();
    try {
        assert.equal(h.svc.status().canRefresh, false);
        assert.ok(
            h.lines.some((l) =>
                /^warn No refresh token is saved with the record of the cTrader account "Second demo"/.test(l),
            ),
        );
        assert.equal(await h.svc.renewAfterRejectedSignIn(OWN.access), false);
        assert.equal(h.calls.length, 0, 'the token endpoint is not asked');
        assert.match(h.events[0].message, /no refresh token is saved with/);
    } finally {
        h.svc.onModuleDestroy();
    }
});

test("an account that signs in with the server's tokens leaves the token service exactly as it was: the file store", async () => {
    for (const saved of [null, { ...SAVED_DEMO, tokens: 'server' }]) {
        const h = tokenHarness({ saved, answers: [granted(NEXT)] });
        await h.svc.onModuleInit();
        try {
            assert.equal(h.svc.accessToken, ENV.access);
            assert.equal(h.svc.status().source, 'environment');
            assert.ok(
                h.lines.includes(
                    'log cTrader access token from the environment, expiry unknown: it is renewed when cTrader rejects it',
                ),
            );
            assert.equal(await h.svc.renewAfterRejectedSignIn(ENV.access), true);
            assert.deepEqual(h.order, ['exchange'], 'the record of an account is neither probed nor written');
            assert.equal(sent(h.calls[0]).refresh_token, ENV.refresh);
            const stored = JSON.parse(fs.readFileSync(h.file, 'utf8'));
            assert.equal(stored.accessToken, NEXT.access);
            assert.equal(fs.statSync(h.file).mode & 0o777, 0o600);
            assert.equal(h.svc.status().source, 'store');
            assert.match(h.events[0].message, /saved to ctrader-token\.json$/);
        } finally {
            h.svc.onModuleDestroy();
        }
    }
});

test("the server's own tokens are recognised, whichever account runs, without changing which pair the server uses", () => {
    const store = {
        accessToken: 'file-access-token-1',
        refreshToken: 'file-refresh-token-1',
        expiresAt: null,
        refreshedAt: null,
    };
    for (const saved of [null, SAVED_DEMO]) {
        const h = tokenHarness({ saved, store });
        const before = h.svc.accessToken;
        for (const t of [ENV.access, ENV.refresh, store.accessToken, store.refreshToken])
            assert.equal(h.svc.isServerToken(t), true);
        for (const t of [OWN.access, OWN.refresh, NEXT.access, '', '   ']) assert.equal(h.svc.isServerToken(t), false);
        assert.equal(h.svc.accessToken, before);
        assert.deepEqual(h.lines, [], 'asking is silent');
    }
});

// ---- an account with its own Open API application ----

const OWN_APP = { clientId: '20481_ownAppClientId0001xyz9', clientSecret: 'own-app-secret/HHHH+8888=' };
const withApp = (over = {}) => {
    const key = deriveAccountKey(API_KEY);
    return record({
        application: 'own',
        clientIdSealed: sealSecret(OWN_APP.clientId, key, `${RECORD}:clientId`),
        clientSecretSealed: sealSecret(OWN_APP.clientSecret, key, `${RECORD}:clientSecret`),
        ...over,
    });
};

test('an account with its own application: read once at start-up, sealed on the record, named in the log without its id or secret', async () => {
    const stored = withApp();
    assert.ok(!JSON.stringify(stored).includes('own-app-secret') && !JSON.stringify(stored).includes('ownAppClientId'));
    const h = identityOf({
        selection: RECORD,
        accounts: { [RECORD]: stored },
        env: { APP_ID: '10001_serverAppClientId77', APP_SECRET },
    });
    await h.svc.ready();
    assert.equal(h.svc.blocked, null);
    assert.equal(h.svc.saved.application, 'own');
    assert.deepEqual(h.svc.ownApplication(), OWN_APP);
    assert.equal(h.svc.ownTokens, true);
    assert.ok(
        h.lines.some((l) => /"Second demo" \(DEMO, account 777, its own tokens, its own application\)/.test(l)),
        h.lines.join(' | '),
    );
    for (const l of h.lines) {
        for (const s of [...EVERY_SECRET, OWN_APP.clientSecret, OWN_APP.clientId]) assert.ok(!l.includes(s), l);
    }
    // the application of the environment as the app may show it: set or not, and the end of APP_ID
    assert.deepEqual(h.svc.serverApplication(), { available: true, clientIdLast4: 'Id77' });
    assert.equal(h.svc.isServerApplication('10001_serverAppClientId77'), true);
    assert.equal(h.svc.isServerApplication(OWN_APP.clientId), false);
    assert.deepEqual(identityOf({ env: { APP_ID: '', APP_SECRET: '' } }).svc.serverApplication(), {
        available: false,
        clientIdLast4: null,
    });
    assert.equal(identityOf({ env: { APP_ID: 'x', APP_SECRET: '' } }).svc.serverApplication().available, false);
});

test('a sealed client secret is bound to its record and field: it does not open as a token or on another record', async () => {
    const h = identityOf();
    const sealed = h.svc.seal(RECORD, 'clientSecret', OWN_APP.clientSecret);
    assert.equal(h.svc.open(RECORD, 'clientSecret', sealed), OWN_APP.clientSecret);
    assert.throws(() => h.svc.open(RECORD, 'clientId', sealed), SecretUnreadable);
    assert.throws(() => h.svc.open(RECORD, 'access', sealed), SecretUnreadable);
    assert.throws(() => h.svc.open('64b000000000000000000002', 'clientSecret', sealed), SecretUnreadable);
});

test('an application that cannot be used blocks the sign-in: sealed under another API_KEY, or with no tokens of its own', async () => {
    const other = deriveAccountKey(`${API_KEY}-rotated`);
    const unreadable = identityOf({
        selection: RECORD,
        accounts: {
            [RECORD]: withApp({
                clientSecretSealed: sealSecret(OWN_APP.clientSecret, other, `${RECORD}:clientSecret`),
            }),
        },
    });
    await unreadable.svc.ready();
    assert.match(unreadable.svc.blocked, /the application saved with the cTrader account "Second demo" cannot be read/);
    assert.equal(unreadable.svc.ownApplication(), null, 'never half an application');
    assert.equal(unreadable.svc.ownPair(), null);

    // the server's tokens were issued to the server's application: they cannot sign in under another
    const mixed = identityOf({
        selection: RECORD,
        accounts: { [RECORD]: withApp({ tokens: 'server', accessTokenSealed: null, refreshTokenSealed: null }) },
    });
    await mixed.svc.ready();
    assert.match(mixed.svc.blocked, /has its own application but no tokens of its own/);
    for (const text of [unreadable.svc.blocked, mixed.svc.blocked, ...unreadable.lines, ...mixed.lines]) {
        for (const s of [...EVERY_SECRET, OWN_APP.clientSecret, OWN_APP.clientId]) assert.ok(!text.includes(s), text);
    }
});

test('the application sign-in: its own application for an account that has one, APP_ID / APP_SECRET for every other', async () => {
    const SERVER_APP = { clientId: 'app-id', clientSecret: APP_SECRET };
    const cases = [
        // the environment, with and without the identity; a saved account under the server's application
        [undefined, SERVER_APP],
        [identityStub(null), SERVER_APP],
        [identityStub(SAVED_DEMO), SERVER_APP],
        [identityStub(SAVED_DEMO, { application: null }), SERVER_APP],
        // a saved account with its own
        [identityStub({ ...SAVED_DEMO, application: 'own' }, { application: OWN_APP }), OWN_APP],
    ];
    for (const [identity, expected] of cases) {
        const b = await broker();
        const { svc, lines } = ctrader(b.port, { identity, token: OWN.access });
        try {
            await svc.onModuleInit();
            await until(() => svc.isAuthorized, 3000, 'the sign-in');
            assert.deepEqual(b.apps, [expected]);
            for (const l of lines) {
                for (const s of [...EVERY_SECRET, OWN_APP.clientSecret, OWN_APP.clientId]) assert.ok(!l.includes(s), l);
            }
        } finally {
            svc.onModuleDestroy();
            await b.close();
        }
    }
});

test('every reconnect of the process signs in under the same application', async () => {
    const b = await broker();
    const { svc } = ctrader(b.port, {
        identity: identityStub({ ...SAVED_DEMO, application: 'own' }, { application: OWN_APP }),
        token: OWN.access,
    });
    try {
        await svc.onModuleInit();
        await until(() => svc.isAuthorized, 3000, 'the sign-in');
        svc.holdSignIn('held for the test');
        await until(() => !svc.connected, 2000, 'the socket to close');
        svc.releaseSignIn();
        await until(() => svc.isAuthorized, 3000, 'the sign-in after the release');
        assert.deepEqual(b.apps, [OWN_APP, OWN_APP]);
    } finally {
        svc.onModuleDestroy();
        await b.close();
    }
});

test("a renewal of an account with its own application exchanges under that application, never under the server's, and the file is never touched", async () => {
    const h = tokenHarness({
        saved: { ...SAVED_DEMO, application: 'own' },
        application: OWN_APP,
        answers: [granted(NEXT)],
    });
    assert.equal(await h.svc.renewAfterRejectedSignIn(OWN.access), true);
    assert.deepEqual(sent(h.calls[0]), {
        grant_type: 'refresh_token',
        refresh_token: OWN.refresh,
        client_id: OWN_APP.clientId,
        client_secret: OWN_APP.clientSecret,
    });
    assert.equal(h.calls[0].url.href, 'https://openapi.ctrader.com/apps/token', 'no credential in the URL');
    assert.deepEqual(h.order, ['probe', 'exchange', 'save', 'use']);
    assert.equal(h.svc.accessToken, NEXT.access);
    assert.deepEqual(
        fs.readdirSync(h.dir),
        [],
        "the server's token store belongs to the server's application: not written",
    );
    noSecretIn(h);
    for (const l of [...h.lines, ...h.events.map((e) => JSON.stringify(e))]) {
        assert.ok(!l.includes(OWN_APP.clientSecret) && !l.includes(OWN_APP.clientId), l);
    }
});

test('a failure that repeats the client secret of an own application is logged and sent without it', async () => {
    const echo = new Error(
        `connect failed for client_secret=${OWN_APP.clientSecret} and ${encodeURIComponent(OWN_APP.clientSecret)}`,
    );
    const h = tokenHarness({ saved: { ...SAVED_DEMO, application: 'own' }, application: OWN_APP, answers: [echo] });
    assert.equal(await h.svc.renewAfterRejectedSignIn(OWN.access), false);
    assert.ok(h.events.length > 0);
    for (const l of [...h.lines, ...h.events.map((e) => JSON.stringify(e))]) {
        assert.ok(!l.includes(OWN_APP.clientSecret) && !l.includes(encodeURIComponent(OWN_APP.clientSecret)), l);
    }
    assert.match(h.events[0].message, /\[hidden\]/);
});

test("an account with its own tokens under the server's application still renews with APP_ID / APP_SECRET", async () => {
    for (const application of [undefined, null]) {
        const h = tokenHarness({ application, answers: [granted(NEXT)] });
        assert.equal(await h.svc.renewAfterRejectedSignIn(OWN.access), true);
        assert.equal(sent(h.calls[0]).client_id, 'app-id');
        assert.equal(sent(h.calls[0]).client_secret, APP_SECRET);
    }
});

// ---- what to do, step by step ----

const guidance = require(path.join(DIST, 'ctrader/account-guidance'));

test('every refusal and every blocked start-up carries what to do, in order, without numbers of its own and without a secret', () => {
    const args = ['Real account', 'LIVE', 'LIVE', true];
    let seen = 0;
    for (const group of [guidance.guide, guidance.blockedGuide]) {
        for (const [name, make] of Object.entries(group)) {
            const g = name === 'notChecked' ? make(['the service is not signed in']) : make(...args);
            seen++;
            assert.equal(typeof g.message, 'string', name);
            assert.ok(g.message.length > 10, name);
            assert.ok(Array.isArray(g.steps) && g.steps.length >= 1, `${name}: no steps`);
            for (const step of g.steps) {
                assert.ok(step.length > 15, `${name}: "${step}"`);
                assert.ok(!/^\d+[.)]/.test(step), `${name}: the page numbers the steps: "${step}"`);
                assert.ok(/[.:)"]$/.test(step), `${name}: a step is a sentence: "${step}"`);
            }
        }
    }
    assert.ok(seen >= 30, `${seen} texts`);
    // the steps name the tabs and buttons as they are on the pages
    const fixed = guidance.guide.fixedWhileRunning('Real account', 'application');
    assert.equal(fixed.steps.length, 6);
    assert.match(fixed.steps[0], /^Settings, cTrader account: press "Use this account" on another account/);
    assert.match(fixed.steps[1], /^Restart the service \(Coolify/);
    assert.match(fixed.steps[2], /press "Change" on "Real account"/);
    assert.match(fixed.steps[3], /^Press "Use this account" on "Real account"/);
    assert.match(fixed.steps[5], /^Bot page: press Start/);
    assert.match(guidance.guide.accountNotFlat('X', '1 waiting order').steps[0], /^Trades, Open positions/);
    assert.match(guidance.guide.loopRuns('X').steps[0], /^Bot page: press Stop/);
    assert.match(guidance.guide.removeSelected('X').steps.at(-1), /press "Remove" on "X"/);
    for (const steps of [
        guidance.next.afterSwitch('X', 'DEMO'),
        guidance.next.afterAdd('X', true),
        guidance.next.afterSwitchBack(),
    ]) {
        assert.ok(steps.length >= 1);
    }
    assert.match(guidance.next.afterAdd('X', true)[0], /press "Use this account" on "X" and type LIVE/);
    assert.deepEqual(guidance.next.nothingMore(), []);
});

test('a refusal is an HTTP error whose body keeps `message` and adds `steps`', () => {
    const e = guidance.refusal(409, guidance.guide.removeSelected('Real account'), { extra: 1 });
    assert.equal(e.getStatus(), 409);
    const body = e.getResponse();
    assert.equal(body.statusCode, 409);
    assert.equal(body.error, 'Conflict');
    assert.equal(body.message, '"Real account" is the selected account: select another account first');
    assert.equal(e.message, body.message, 'what the audit log and an old client read');
    assert.equal(body.steps.length, 3);
    assert.equal(body.extra, 1);
    assert.equal(guidance.stepsLine(['First.', 'Second.']), '1. First. 2. Second.');
});

test('a blocked start-up says what to do: in the identity, in the log, and in the status of the sign-in', async () => {
    const h = identityOf({ selection: RECORD, accounts: {} });
    await h.svc.ready();
    assert.ok(h.svc.blockedSteps.length >= 2);
    assert.match(h.svc.blockedSteps[0], /press "Use this account" on an account in the list/);
    assert.ok(
        h.lines.some((l) => /^error What to do: 1\. Settings, cTrader account: .* 2\. Restart the service/.test(l)),
        h.lines.join(' | '),
    );
    assert.deepEqual(identityOf().svc.blockedSteps, [], 'nothing blocks: nothing to do');

    const steps = ['Restart the service.', 'Bot page: press Start.'];
    const { svc } = ctrader(9, {
        identity: { ...identityStub(null, { blocked: 'the selected account no longer exists' }), blockedSteps: steps },
    });
    try {
        await svc.onModuleInit();
        assert.deepEqual(svc.accountStatus().steps, steps);
    } finally {
        svc.onModuleDestroy();
    }
});

test('a held sign-in keeps its steps in the status until it is released', async () => {
    const b = await broker();
    const { svc } = ctrader(b.port, { identity: identityStub(null) });
    try {
        await svc.onModuleInit();
        await until(() => svc.isAuthorized, 3000, 'the sign-in');
        assert.deepEqual(svc.accountStatus().steps, []);
        svc.holdSignIn('another account was selected', ['Restart the service.', 'Bot page: press Start.']);
        assert.deepEqual(svc.accountStatus().steps, ['Restart the service.', 'Bot page: press Start.']);
        svc.releaseSignIn();
        assert.deepEqual(svc.accountStatus().steps, []);
        assert.equal(svc.accountStatus().held, null);
    } finally {
        svc.onModuleDestroy();
        await b.close();
    }
});
