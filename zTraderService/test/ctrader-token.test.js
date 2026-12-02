/**
 * The cTrader access token renews itself.
 *
 * Until 2 Dec 2026 ACCESS_TOKEN was a static environment value that lasts about 30 days. When it ran
 * out, the sign-in failed with CH_ACCESS_TOKEN_INVALID once a minute and the bot was blind until
 * somebody exchanged the refresh token by hand (last done on 30 Nov 2026). A server that runs
 * unattended cannot wait for that.
 *
 * The exchange rotates the refresh token: the old one is dead as soon as the broker answers. So the
 * things proven here are mostly about never losing the new pair:
 *
 *  - a renewal writes both tokens to the store (mode 0600) before anything uses them, and a restart
 *    reads them back; the rotated refresh token is the one sent next time
 *  - a failed exchange or a malformed answer changes nothing on disk, and says what happens next
 *  - one attempt in ten minutes; a token the broker has just issued is not renewed again
 *  - the store wins over the environment at start-up, unless ACCESS_TOKEN was set anew by hand
 *  - a known expiry less than five days away renews without waiting for a rejection
 *  - CtraderService signs in again with the new token; AccountService reads the balance with it
 *  - no token and no secret in any log line or event
 *
 * No network: the HTTP call is replaced on every instance and the global fetch throws. The broker is
 * a local stub (plain ws on 127.0.0.1). Stores live in temp directories.
 * Uses dist/ and proto/: npm run build:api && node --test test/ctrader-token.test.js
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
const { CtraderTokenService, CTRADER_TOKEN_EVENT, isAccessTokenError } = require(
    path.join(DIST, 'ctrader/ctrader-token.service'),
);
const { CtraderService } = require(path.join(DIST, 'ctrader/ctrader.service'));
const { AccountService } = require(path.join(DIST, 'account/account.service'));
const { TelegramService } = require(path.join(DIST, 'telegram/telegram.service'));

// belt and braces: whatever a test forgets to replace, nothing here reaches the network
let globalFetchCalls = 0;
const noNetwork = () => {
    globalFetchCalls++;
    throw new Error('network is off in this test');
};
globalThis.fetch = noNetwork;

// made-up values, with characters that change under URL encoding
const OLD = { access: 'old-access/AAAA+1111=', refresh: 'old-refresh/BBBB+2222=' };
const NEW = { access: 'new-access/DDDD+4444=', refresh: 'new-refresh/EEEE+5555=' };
const THIRD = { access: 'third-access/FFFF+6666=', refresh: 'third-refresh/GGGG+7777=' };
const SECRET = 'app-secret/CCCC+3333=';
const EVERY_SECRET = [OLD.access, OLD.refresh, NEW.access, NEW.refresh, THIRD.access, THIRD.refresh, SECRET];
const EXPIRES_IN = 2_628_000; // what the broker answered on 30 Nov 2026
const T0 = Date.parse('2026-12-02T10:00:00.000Z');
const MIN = 60_000;
const HOUR = 60 * MIN;
const DAY = 24 * HOUR;

const dirs = [];
after(() => {
    for (const d of dirs) {
        try {
            fs.chmodSync(d, 0o700);
        } catch {
            /* already gone */
        }
        fs.rmSync(d, { recursive: true, force: true });
    }
});
const tempDir = () => {
    const d = fs.mkdtempSync(path.join(os.tmpdir(), 'zt-token-'));
    dirs.push(d);
    return d;
};

const answer = (body, status = 200) => ({
    status,
    text: async () => (typeof body === 'string' ? body : JSON.stringify(body)),
});
const granted = (pair, extra = {}) =>
    answer({ accessToken: pair.access, refreshToken: pair.refresh, expiresIn: EXPIRES_IN, tokenType: 'bearer', errorCode: null, ...extra });

/**
 * A token service over a temp directory. `answers` is the queue of what the token endpoint says
 * (an answer, an Error to throw, or a function); `store` is written before the service starts.
 */
function harness({ dir = tempDir(), env = {}, store, answers = [], clock = { t: T0 } } = {}) {
    const file = path.join(dir, 'ctrader-token.json');
    if (store !== undefined) {
        fs.writeFileSync(file, typeof store === 'string' ? store : JSON.stringify(store), { mode: 0o600 });
    }
    const cfg = {
        APP_ID: 'app-id',
        APP_SECRET: SECRET,
        ACCESS_TOKEN: OLD.access,
        REFRESH_TOKEN: OLD.refresh,
        // the store sits next to the settings file, as on the server's data volume
        GOLD_SETTINGS_FILE: path.join(dir, 'runtime-settings.json'),
        ...env,
    };
    const events = [];
    const lines = [];
    const calls = [];
    const svc = new CtraderTokenService(
        { get: (k, d) => (cfg[k] !== undefined ? cfg[k] : d) },
        {
            emit: (name, e) => {
                events.push({ name, ...e });
                return true;
            },
        },
    );
    const say = (level) => (m) => lines.push(`${level} ${String(m)}`);
    svc.logger = { log: say('log'), warn: say('warn'), error: say('error'), debug: say('debug') };
    svc.now = () => clock.t;
    svc.http = async (url, init) => {
        calls.push({ url: new URL(url), init });
        const a = answers.shift();
        if (a === undefined) throw new Error('the test queued no answer for this call');
        if (a instanceof Error) throw a;
        return typeof a === 'function' ? a() : a;
    };
    return { svc, dir, file, cfg, events, lines, calls, answers, clock };
}
const readStore = (file) => JSON.parse(fs.readFileSync(file, 'utf8'));
const modeOf = (file) => fs.statSync(file).mode & 0o777;
// the four fields travel as a form body, never in the URL
const sent = (call) => Object.fromEntries(new URLSearchParams(call.init.body));

// ---- a renewal ----

test('a renewal saves both tokens (0600) before using them, and the next start reads the new one', async () => {
    const h = harness({ answers: [granted(NEW)] });
    assert.equal(h.svc.accessToken, OLD.access, 'no store yet: the environment token');
    assert.equal(h.svc.status().source, 'environment');
    assert.equal(h.svc.status().expiresAt, null);

    // what the service would sign in with at the moment the store is written: still the old token
    let inUseWhileSaving;
    const persist = h.svc.persist.bind(h.svc);
    h.svc.persist = (pair) => {
        inUseWhileSaving = h.svc.accessToken;
        persist(pair);
    };

    assert.equal(await h.svc.renewAfterRejectedSignIn(OLD.access), true);
    assert.equal(inUseWhileSaving, OLD.access, 'the new pair was on disk before it was used');
    assert.equal(h.svc.accessToken, NEW.access);

    const saved = readStore(h.file);
    assert.equal(saved.accessToken, NEW.access);
    assert.equal(saved.refreshToken, NEW.refresh);
    assert.equal(saved.expiresAt, new Date(T0 + EXPIRES_IN * 1000).toISOString());
    assert.equal(saved.refreshedAt, new Date(T0).toISOString());
    assert.equal(modeOf(h.file), 0o600);
    assert.deepEqual(fs.readdirSync(h.dir), ['ctrader-token.json'], 'no temp or probe file left behind');

    // the exchange: a POST to the broker's endpoint with the four fields, the old refresh token among them
    assert.equal(h.calls.length, 1);
    assert.equal(h.calls[0].url.href, 'https://openapi.ctrader.com/apps/token', 'no credential in the URL');
    assert.equal(h.calls[0].init.method, 'POST');
    assert.equal(h.calls[0].init.headers['Content-Type'], 'application/x-www-form-urlencoded');
    assert.deepEqual(sent(h.calls[0]), {
        grant_type: 'refresh_token',
        refresh_token: OLD.refresh,
        client_id: 'app-id',
        client_secret: SECRET,
    });

    assert.deepEqual(
        h.events.map((e) => [e.name, e.kind, e.reason, e.expiresAt]),
        [[CTRADER_TOKEN_EVENT, 'refreshed', 'sign-in', saved.expiresAt]],
    );
    assert.match(h.events[0].message, /access token renewed .*valid until 2027-01-01.*saved to/);

    // a restart with the same (now dead) environment values: the store is what counts
    const restarted = harness({ dir: h.dir });
    assert.equal(restarted.svc.accessToken, NEW.access);
    assert.deepEqual(restarted.svc.status(), {
        source: 'store',
        expiresAt: saved.expiresAt,
        refreshedAt: saved.refreshedAt,
        canRefresh: true,
        unsaved: false,
    });
});

test('the rotated refresh token is the one sent on the following renewal, also after a restart', async () => {
    const h = harness({ answers: [granted(NEW)] });
    await h.svc.renewAfterRejectedSignIn(OLD.access);

    // 26 days later, another process: the token is within five days of its expiry
    const later = harness({ dir: h.dir, answers: [granted(THIRD)], clock: { t: T0 + 26 * DAY } });
    assert.equal(await later.svc.check(), true);
    assert.equal(sent(later.calls[0]).refresh_token, NEW.refresh, 'not the dead one from the environment');
    assert.equal(later.svc.accessToken, THIRD.access);
    assert.equal(readStore(h.file).refreshToken, THIRD.refresh);
    assert.equal(modeOf(h.file), 0o600);
});

test('the answer may spell its fields in snake_case; without a new refresh token the old one stays', async () => {
    const snake = harness({
        answers: [answer({ access_token: NEW.access, refresh_token: NEW.refresh, expires_in: String(EXPIRES_IN), token_type: 'bearer' })],
    });
    assert.equal(await snake.svc.renewAfterRejectedSignIn(OLD.access), true);
    assert.deepEqual(
        [readStore(snake.file).accessToken, readStore(snake.file).refreshToken, readStore(snake.file).expiresAt],
        [NEW.access, NEW.refresh, new Date(T0 + EXPIRES_IN * 1000).toISOString()],
    );

    const bare = harness({ answers: [answer({ accessToken: NEW.access })] });
    assert.equal(await bare.svc.renewAfterRejectedSignIn(OLD.access), true);
    const saved = readStore(bare.file);
    assert.equal(saved.accessToken, NEW.access);
    assert.equal(saved.refreshToken, OLD.refresh);
    assert.equal(saved.expiresAt, null, 'no expiry stated: nothing is renewed ahead of time');
    bare.clock.t += 40 * DAY;
    assert.equal(await bare.svc.check(), false);
    assert.equal(bare.calls.length, 1);
});

// ---- a renewal that fails ----

const FAILURES = {
    'the endpoint cannot be reached': () => new Error('fetch failed'),
    'the request times out': () => Object.assign(new Error('The operation was aborted due to timeout'), { name: 'TimeoutError' }),
    'HTTP 500': () => answer('<html>Internal Server Error</html>', 500),
    'HTTP 502 with a JSON body that has no token': () => answer({ message: 'bad gateway' }, 502),
    'the broker refuses (camelCase)': () =>
        answer({ errorCode: 'ACCESS_DENIED', description: 'Access denied. Make sure the refresh token is not expired.', accessToken: null }),
    'the broker refuses (snake_case)': () => answer({ error: 'invalid_grant', error_description: 'refresh token is invalid' }, 400),
    'an error code next to a token is still an error': () => answer({ errorCode: 'ACCESS_DENIED', accessToken: NEW.access, refreshToken: NEW.refresh }),
    'not JSON': () => answer('OK'),
    'a JSON array': () => answer([NEW.access]),
    'JSON without an access token': () => answer({ refreshToken: NEW.refresh, expiresIn: EXPIRES_IN }),
    'an empty access token': () => answer({ accessToken: '  ', refreshToken: NEW.refresh }),
};

test('a failed exchange or a malformed answer changes nothing on disk', async () => {
    const STORE = { accessToken: OLD.access, refreshToken: OLD.refresh, expiresAt: new Date(T0 + 20 * DAY).toISOString(), refreshedAt: new Date(T0 - 10 * DAY).toISOString() };
    for (const [name, make] of Object.entries(FAILURES)) {
        // with a store: its bytes stay as they were
        const h = harness({ store: STORE, answers: [make()] });
        const before = fs.readFileSync(h.file);
        assert.equal(await h.svc.renewAfterRejectedSignIn(OLD.access), false, name);
        assert.equal(h.calls.length, 1, name);
        assert.ok(fs.readFileSync(h.file).equals(before), `${name}: the store was rewritten`);
        assert.deepEqual(fs.readdirSync(h.dir), ['ctrader-token.json'], name);
        assert.equal(h.svc.accessToken, OLD.access, name);
        assert.equal(h.events.length, 1, name);
        assert.equal(h.events[0].kind, 'refresh_failed', name);

        // without one: none appears
        const bare = harness({ answers: [make()] });
        assert.equal(await bare.svc.renewAfterRejectedSignIn(OLD.access), false, name);
        assert.deepEqual(fs.readdirSync(bare.dir), [], `${name}: a file was created`);
        assert.equal(bare.svc.accessToken, OLD.access, name);
    }
});

test('a failed renewal says plainly what it means for the sign-in', async () => {
    // the token is already rejected: the bot is not signed in
    const rejected = harness({ answers: [answer({ errorCode: 'ACCESS_DENIED', description: 'Access denied' })] });
    await rejected.svc.renewAfterRejectedSignIn(OLD.access);
    const now = rejected.events[0].message;
    assert.match(now, /could not be renewed: the broker refused the refresh token \(ACCESS_DENIED: Access denied\)/);
    assert.match(now, /the bot is not signed in: it cannot read prices, place orders or manage open positions/);
    assert.match(now, /set a new ACCESS_TOKEN and REFRESH_TOKEN and restart/);
    assert.ok(rejected.lines.some((l) => l.startsWith('error ') && l.includes('could not be renewed')));

    // the token still works, the renewal ahead of its expiry failed: sign-in stops when it expires
    const expiresAt = new Date(T0 + 3 * DAY).toISOString();
    const ahead = harness({
        store: { accessToken: OLD.access, refreshToken: OLD.refresh, expiresAt, refreshedAt: null },
        answers: [answer('', 503)],
    });
    assert.equal(await ahead.svc.check(), false);
    const soon = ahead.events[0].message;
    assert.equal(ahead.events[0].reason, 'expiry');
    assert.match(soon, /could not be renewed: the token endpoint answered HTTP 503/);
    assert.ok(soon.includes(`The current token still works until ${expiresAt}. When it expires the sign-in stops`), soon);
});

test('without a refresh token, or without the application id and secret, nothing is sent', async () => {
    for (const env of [{ REFRESH_TOKEN: '' }, { REFRESH_TOKEN: '   ' }, { APP_ID: '' }, { APP_SECRET: undefined }]) {
        const h = harness({ env, answers: [granted(NEW)] });
        if (env.APP_SECRET === undefined) delete h.cfg.APP_SECRET;
        assert.equal(await h.svc.renewAfterRejectedSignIn(OLD.access), false);
        assert.equal(h.calls.length, 0);
        assert.match(h.events[0].message, /no refresh token is configured \(REFRESH_TOKEN\)|APP_ID \/ APP_SECRET are not set/);
        assert.deepEqual(fs.readdirSync(h.dir), []);
    }
    // and start-up warns about a token that cannot be renewed
    const h = harness({ env: { REFRESH_TOKEN: '' } });
    h.svc.onModuleInit();
    h.svc.onModuleDestroy();
    assert.ok(h.lines.some((l) => l.startsWith('warn ') && /cannot be renewed, and sign-in stops when it expires/.test(l)));
});

test('a store that cannot be written stops the renewal before the refresh token is spent', { skip: process.getuid?.() === 0 }, async () => {
    const h = harness({ answers: [granted(NEW)] });
    fs.chmodSync(h.dir, 0o500);
    try {
        assert.equal(await h.svc.renewAfterRejectedSignIn(OLD.access), false);
    } finally {
        fs.chmodSync(h.dir, 0o700);
    }
    assert.equal(h.calls.length, 0, 'the exchange would have killed the only refresh token');
    assert.match(h.events[0].message, /token store .* is not writable \(EACCES\), so the refresh token was not spent/);
    assert.equal(h.svc.accessToken, OLD.access);
});

test('a save that fails after the exchange keeps the new pair in memory, says so, and is retried', async (t) => {
    t.mock.timers.enable({ apis: ['setTimeout'] });
    const h = harness({ answers: [granted(NEW)] });
    const persist = h.svc.persist.bind(h.svc);
    h.svc.persist = () => {
        throw Object.assign(new Error('ENOSPC: no space left on device'), { code: 'ENOSPC' });
    };
    assert.equal(await h.svc.renewAfterRejectedSignIn(OLD.access), true, 'the old pair is dead: the new one is all there is');
    assert.equal(h.svc.accessToken, NEW.access);
    assert.equal(h.svc.status().unsaved, true);
    assert.equal(h.events[0].kind, 'refresh_failed');
    assert.match(h.events[0].message, /renewed but could not be saved to .* \(ENOSPC\)\. It is held in memory only/);
    assert.equal(fs.existsSync(h.file), false);

    // five minutes later the disk is still full, five minutes after that it is not
    t.mock.timers.tick(5 * MIN);
    assert.equal(h.svc.status().unsaved, true);
    assert.equal(fs.existsSync(h.file), false);
    h.svc.persist = persist;
    t.mock.timers.tick(5 * MIN - 1);
    assert.equal(h.svc.status().unsaved, true);
    t.mock.timers.tick(1);
    assert.equal(h.svc.status().unsaved, false);
    assert.equal(readStore(h.file).refreshToken, NEW.refresh);
    assert.equal(modeOf(h.file), 0o600);
    assert.equal(h.calls.length, 1, 'saving again is not another exchange');
});

// ---- how often ----

test('one attempt in ten minutes, however often the sign-in is rejected', async () => {
    // an expired token in the store, so that the timer wants to renew it as well
    const h = harness({
        store: { accessToken: OLD.access, refreshToken: OLD.refresh, expiresAt: new Date(T0 - HOUR).toISOString(), refreshedAt: null },
        answers: [answer('', 500), answer('', 500), granted(NEW)],
    });
    assert.equal(await h.svc.renewAfterRejectedSignIn(OLD.access), false);
    assert.equal(h.calls.length, 1);

    // the sign-in fails again every minute, and the timer comes round too
    for (const minutes of [1, 2, 5, 9]) {
        h.clock.t = T0 + minutes * MIN;
        assert.equal(await h.svc.renewAfterRejectedSignIn(OLD.access), false);
        assert.equal(await h.svc.check(), false);
    }
    h.clock.t = T0 + 10 * MIN - 1;
    assert.equal(await h.svc.renewAfterRejectedSignIn(OLD.access), false);
    assert.equal(h.calls.length, 1, 'still the one attempt');

    // the timer's attempt counts against the same limit as a rejected sign-in
    h.clock.t = T0 + 10 * MIN;
    assert.equal(await h.svc.check(), false);
    assert.equal(h.calls.length, 2);
    h.clock.t = T0 + 15 * MIN;
    assert.equal(await h.svc.renewAfterRejectedSignIn(OLD.access), false);
    assert.equal(h.calls.length, 2);
    h.clock.t = T0 + 20 * MIN;
    assert.equal(await h.svc.renewAfterRejectedSignIn(OLD.access), true);
    assert.equal(h.calls.length, 3);

    // every attempt is logged; the event (Telegram) for a failure goes out once in six hours
    assert.equal(h.lines.filter((l) => l.startsWith('error ') && l.includes('could not be renewed')).length, 2);
    assert.deepEqual(h.events.map((e) => e.kind), ['refresh_failed', 'refreshed']);
});

test('two rejections at the same moment share one exchange', async () => {
    let release;
    const h = harness({ answers: [() => new Promise((r) => (release = () => r(granted(NEW))))] });
    const a = h.svc.renewAfterRejectedSignIn(OLD.access);
    const b = h.svc.renewAfterRejectedSignIn(OLD.access);
    const c = h.svc.check();
    await new Promise((r) => setImmediate(r));
    release();
    assert.deepEqual(await Promise.all([a, b, c]), [true, true, false]);
    assert.equal(h.calls.length, 1);
});

test('a token the broker has just issued and rejects all the same is not renewed again', async () => {
    const h = harness({ answers: [granted(NEW), granted(THIRD)] });
    assert.equal(await h.svc.renewAfterRejectedSignIn(OLD.access), true);

    // a sign-in that was sent with the old token and rejected after the renewal: just sign in again
    assert.equal(await h.svc.renewAfterRejectedSignIn(OLD.access), true);
    assert.equal(h.calls.length, 1);

    // the new token rejected in its first minutes: tried again quietly
    h.clock.t = T0 + 1 * MIN;
    assert.equal(await h.svc.renewAfterRejectedSignIn(NEW.access), false);
    assert.equal(h.events.length, 1);

    // still rejected: said once, and no second exchange ten minutes later (it would rotate for ever)
    for (const minutes of [3, 4, 11, 30, 300]) {
        h.clock.t = T0 + minutes * MIN;
        assert.equal(await h.svc.renewAfterRejectedSignIn(NEW.access), false);
    }
    assert.equal(h.calls.length, 1);
    assert.deepEqual(h.events.map((e) => e.kind), ['refreshed', 'refresh_failed']);
    assert.match(h.events[1].message, /cTrader rejects the token it issued at 2026-12-02T10:00:00.000Z, so renewing it again would not help/);
    assert.match(h.events[1].message, /DEMO_ACCOUNT_ID \/ LIVE_ACCOUNT_ID/);

    // six hours after it was issued, one more try
    h.clock.t = T0 + 6 * HOUR;
    assert.equal(await h.svc.renewAfterRejectedSignIn(NEW.access), true);
    assert.equal(h.calls.length, 2);
    assert.equal(sent(h.calls[1]).refresh_token, NEW.refresh);
});

// ---- store or environment ----

test('the store wins over the environment at start-up', () => {
    const expiresAt = new Date(T0 + 20 * DAY).toISOString();
    const h = harness({ store: { accessToken: NEW.access, refreshToken: NEW.refresh, expiresAt, refreshedAt: new Date(T0 - 10 * DAY).toISOString() } });
    assert.equal(h.svc.accessToken, NEW.access);
    assert.equal(h.svc.status().source, 'store');
    assert.equal(h.svc.status().expiresAt, expiresAt);
    h.svc.onModuleInit();
    h.svc.onModuleDestroy();
    assert.ok(h.lines.some((l) => l.includes(`from the store (`) && l.includes(`valid until ${expiresAt}`)), h.lines.join('\n'));
});

test('CTRADER_TOKEN_FILE moves the store; by default it sits next to GOLD_SETTINGS_FILE', async () => {
    const elsewhere = path.join(tempDir(), 'deep', 'token.json');
    const h = harness({ env: { CTRADER_TOKEN_FILE: elsewhere }, answers: [granted(NEW)] });
    await h.svc.renewAfterRejectedSignIn(OLD.access);
    assert.equal(readStore(elsewhere).accessToken, NEW.access);
    assert.equal(modeOf(elsewhere), 0o600);
    assert.equal(fs.existsSync(h.file), false);
    // a blank value is "not set"
    const blank = harness({ env: { CTRADER_TOKEN_FILE: ' ' }, answers: [granted(NEW)] });
    await blank.svc.renewAfterRejectedSignIn(OLD.access);
    assert.equal(readStore(blank.file).accessToken, NEW.access);
});

test('an ACCESS_TOKEN set by hand after the store was written is newer than the store', async () => {
    const h = harness({ answers: [granted(NEW)] });
    await h.svc.renewAfterRejectedSignIn(OLD.access);
    const bytes = fs.readFileSync(h.file);

    // the chain broke (say), and the owner put a fresh pair into the environment
    const mended = harness({ dir: h.dir, env: { ACCESS_TOKEN: THIRD.access, REFRESH_TOKEN: THIRD.refresh }, answers: [granted(OLD)] });
    assert.equal(mended.svc.accessToken, THIRD.access);
    assert.equal(mended.svc.status().source, 'environment');
    assert.ok(mended.lines.some((l) => l.startsWith('warn ') && /ACCESS_TOKEN in the environment was changed after/.test(l)));
    assert.ok(fs.readFileSync(h.file).equals(bytes), 'the store is only replaced by a renewal');
    // ...whose refresh token is the one from the environment
    mended.clock.t = T0 + 7 * HOUR;
    await mended.svc.renewAfterRejectedSignIn(THIRD.access);
    assert.equal(sent(mended.calls[0]).refresh_token, THIRD.refresh);

    // the same environment as when the store was written, or no ACCESS_TOKEN at all: the store
    for (const env of [{}, { ACCESS_TOKEN: '' }, { REFRESH_TOKEN: '' }]) {
        const same = harness({ dir: tempDir(), answers: [granted(NEW)] });
        await same.svc.renewAfterRejectedSignIn(OLD.access);
        const again = harness({ dir: same.dir, env });
        assert.equal(again.svc.accessToken, NEW.access, JSON.stringify(env));
        assert.equal(again.svc.status().canRefresh, true);
    }
});

test('a hand-set pair that does not work gives way to the pair in the store', async () => {
    const h = harness({ answers: [granted(NEW)] });
    await h.svc.renewAfterRejectedSignIn(OLD.access); // the store now holds NEW, written under ACCESS_TOKEN = OLD
    const bytes = fs.readFileSync(h.file);
    const handSet = { ACCESS_TOKEN: THIRD.access, REFRESH_TOKEN: THIRD.refresh };

    // an old pair put back into the environment by mistake: cTrader rejects it and refuses its refresh token
    const back = harness({ dir: h.dir, env: handSet, answers: [answer({ errorCode: 'ACCESS_DENIED', description: 'Access denied' })] });
    assert.equal(back.svc.accessToken, THIRD.access, 'the hand-set token is tried first');
    assert.equal(await back.svc.renewAfterRejectedSignIn(THIRD.access), true, 'sign in again, with the store token');
    assert.equal(back.svc.accessToken, NEW.access);
    assert.equal(back.svc.status().source, 'store');
    assert.equal(sent(back.calls[0]).refresh_token, THIRD.refresh);
    assert.ok(fs.readFileSync(h.file).equals(bytes), 'the store is as it was');
    assert.deepEqual(back.events, [], 'a working token is in place: nothing to report as failed');
    assert.ok(back.lines.some((l) => l.startsWith('warn ') && /in the environment do not work .*using the pair saved in/.test(l)));

    // no refresh token came with it: nothing to try, straight to the store
    const bare = harness({ dir: h.dir, env: { ACCESS_TOKEN: THIRD.access, REFRESH_TOKEN: '' } });
    assert.equal(await bare.svc.renewAfterRejectedSignIn(THIRD.access), true);
    assert.equal(bare.calls.length, 0);
    assert.equal(bare.svc.accessToken, NEW.access);

    // an endpoint that does not answer proves nothing about the hand-set pair: it stays, and the failure is reported
    const down = harness({ dir: h.dir, env: handSet, answers: [new Error('fetch failed')] });
    assert.equal(await down.svc.renewAfterRejectedSignIn(THIRD.access), false);
    assert.equal(down.svc.accessToken, THIRD.access);
    assert.equal(down.events[0].kind, 'refresh_failed');
    assert.ok(fs.readFileSync(h.file).equals(bytes));
});

test('a store that cannot be parsed falls back to the environment and its content is not echoed', () => {
    for (const store of [`{"accessToken":"${NEW.access}"`, '[]', 'null', JSON.stringify({ refreshToken: NEW.refresh })]) {
        const h = harness({ store });
        assert.equal(h.svc.accessToken, OLD.access);
        assert.equal(h.svc.status().source, 'environment');
        assert.ok(h.lines.some((l) => l.startsWith('error ') && /is not a valid token store/.test(l)));
        for (const l of h.lines) for (const s of EVERY_SECRET) assert.ok(!l.includes(s), l);
    }
});

test('a store that lost its mode (a restored backup) is tightened to 0600 when it is read', () => {
    const h = harness({ store: { accessToken: NEW.access, refreshToken: NEW.refresh, expiresAt: null, refreshedAt: null } });
    fs.chmodSync(h.file, 0o644);
    assert.equal(h.svc.accessToken, NEW.access);
    assert.equal(modeOf(h.file), 0o600);
});

// ---- ahead of the expiry ----

test('a known expiry less than five days away renews on the timer; an unknown one never does', async () => {
    const expiresAt = new Date(T0 + 30 * DAY).toISOString();
    const h = harness({
        store: { accessToken: OLD.access, refreshToken: OLD.refresh, expiresAt, refreshedAt: new Date(T0).toISOString() },
        answers: [granted(NEW)],
    });
    for (const day of [1, 10, 20, 24.9]) {
        h.clock.t = T0 + day * DAY;
        assert.equal(await h.svc.check(), false, `day ${day}`);
    }
    assert.equal(h.calls.length, 0);

    h.clock.t = T0 + 25 * DAY + 1; // five days left, less a millisecond
    assert.equal(await h.svc.check(), true);
    assert.equal(h.calls.length, 1);
    assert.equal(h.events[0].kind, 'refreshed');
    assert.equal(h.events[0].reason, 'expiry');
    assert.match(h.events[0].message, /the old one was close to its expiry/);
    assert.equal(readStore(h.file).expiresAt, new Date(h.clock.t + EXPIRES_IN * 1000).toISOString());
    // and then it is quiet again for 25 days
    h.clock.t += DAY;
    assert.equal(await h.svc.check(), false);
    assert.equal(h.calls.length, 1);

    // a token from the environment: no expiry is known, the rejected sign-in is what renews it
    const env = harness({ answers: [granted(NEW)] });
    for (const day of [0, 29, 31, 400]) {
        env.clock.t = T0 + day * DAY;
        assert.equal(await env.svc.check(), false);
    }
    assert.equal(env.calls.length, 0);
});

test('a token found already expired at start-up is renewed by the first check', async () => {
    const h = harness({
        store: { accessToken: OLD.access, refreshToken: OLD.refresh, expiresAt: new Date(T0 - DAY).toISOString(), refreshedAt: new Date(T0 - 31 * DAY).toISOString() },
        answers: [granted(NEW)],
    });
    assert.equal(await h.svc.check(), true);
    assert.equal(h.svc.accessToken, NEW.access);
});

test('the timer runs the check a minute after start-up and every six hours', async (t) => {
    t.mock.timers.enable({ apis: ['setTimeout', 'setInterval'] });
    const h = harness({ store: { accessToken: OLD.access, refreshToken: OLD.refresh, expiresAt: new Date(T0 + 30 * DAY).toISOString(), refreshedAt: null } });
    let checks = 0;
    h.svc.check = async () => {
        checks++;
        return false;
    };
    h.svc.onModuleInit();
    t.mock.timers.tick(59_000);
    assert.equal(checks, 0);
    t.mock.timers.tick(1_000);
    assert.equal(checks, 1);
    t.mock.timers.tick(6 * HOUR);
    assert.equal(checks, 2);
    t.mock.timers.tick(12 * HOUR);
    assert.equal(checks, 4);
    h.svc.onModuleDestroy();
    t.mock.timers.tick(24 * HOUR);
    assert.equal(checks, 4, 'nothing runs after shutdown');
});

// ---- nothing secret is written anywhere ----

test('no token and no secret reaches a log line or an event', async () => {
    const leaky = (text) => `${text} refresh_token=${OLD.refresh} client_secret=${SECRET} ${encodeURIComponent(OLD.refresh)} ${OLD.access}`;
    const scenarios = [
        // a renewal, then a second one
        async () => {
            const h = harness({ answers: [granted(NEW), granted(THIRD)] });
            h.svc.onModuleInit();
            await h.svc.renewAfterRejectedSignIn(OLD.access);
            h.clock.t += 26 * DAY;
            await h.svc.check();
            h.svc.onModuleDestroy();
            return h;
        },
        // the broker echoes what it was sent in its refusal
        async () => {
            const h = harness({ answers: [answer({ errorCode: 'ACCESS_DENIED', description: leaky('Access denied for') })] });
            await h.svc.renewAfterRejectedSignIn(OLD.access);
            return h;
        },
        // the HTTP client puts the whole URL into its error
        async () => {
            const h = harness();
            h.svc.http = async (url) => {
                throw new Error(`request to ${url} failed, reason: ${leaky('socket hang up')}`);
            };
            await h.svc.renewAfterRejectedSignIn(OLD.access);
            return h;
        },
        // start-up from a store, a failed renewal ahead of the expiry, the ten-minute limit
        async () => {
            const h = harness({
                store: { accessToken: NEW.access, refreshToken: NEW.refresh, expiresAt: new Date(T0 + DAY).toISOString(), refreshedAt: null },
                answers: [answer(leaky('<html>'), 500)],
            });
            h.svc.onModuleInit();
            await h.svc.check();
            await h.svc.renewAfterRejectedSignIn(NEW.access);
            h.svc.onModuleDestroy();
            return h;
        },
        // the save fails after the exchange
        async () => {
            const h = harness({ answers: [granted(NEW)] });
            h.svc.persist = () => {
                throw new Error(leaky(`EACCES: permission denied, open '${h.file}'`));
            };
            await h.svc.renewAfterRejectedSignIn(OLD.access);
            await h.svc.check();
            return h;
        },
    ];
    let checked = 0;
    for (const run of scenarios) {
        const h = await run();
        const texts = [...h.lines, ...h.events.map((e) => JSON.stringify(e))];
        assert.ok(texts.length > 0);
        for (const text of texts) {
            for (const s of EVERY_SECRET) {
                assert.ok(!text.includes(s), `a secret in: ${text}`);
                assert.ok(!text.includes(encodeURIComponent(s)), `an encoded secret in: ${text}`);
            }
            // nor the directory the store lives in
            assert.ok(!text.includes(h.dir), `an absolute path in: ${text}`);
            checked++;
        }
    }
    assert.ok(checked >= 10, `only ${checked} lines were checked`);
});

test('under NODE_ENV=test the real endpoint is never called, even when a test forgets to replace the call', async () => {
    const h = harness({ env: { NODE_ENV: 'test' } });
    // the same configuration, but the HTTP call is the class's own
    const real = new CtraderTokenService({ get: (k, d) => (h.cfg[k] !== undefined ? h.cfg[k] : d) }, { emit: () => true });
    real.logger = h.svc.logger;
    const before = globalFetchCalls;
    assert.equal(await real.renewAfterRejectedSignIn(OLD.access), false);
    assert.equal(globalFetchCalls, before, 'fetch was reached');
    assert.ok(h.lines.some((l) => /never called under NODE_ENV=test/.test(l)));
});

test('which sign-in errors are about the access token', () => {
    assert.equal(isAccessTokenError('CH_ACCESS_TOKEN_INVALID'), true);
    assert.equal(isAccessTokenError('OA_AUTH_TOKEN_EXPIRED'), true);
    // wrong application id or secret: a new token would not help
    assert.equal(isAccessTokenError('CH_CLIENT_AUTH_FAILURE'), false);
    assert.equal(isAccessTokenError('ACCOUNT_NOT_AUTHORIZED'), false);
    assert.equal(isAccessTokenError(undefined), false);
    assert.equal(isAccessTokenError(104), false);
});

// ---- the services that use the token ----

const APP_AUTH_REQ = 2100;
const APP_AUTH_RES = 2101;
const ACCOUNT_AUTH_REQ = 2102;
const ACCOUNT_AUTH_RES = 2103;
const ERROR_RES = 2142;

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

/** a broker stub that signs in only the access tokens `accepts(token)` allows, and records each one it was shown */
async function broker(accepts) {
    await loadRoot();
    const wss = new WebSocketServer({ port: 0, host: '127.0.0.1' });
    await new Promise((r) => wss.once('listening', r));
    const shown = [];
    let connections = 0;
    wss.on('connection', (ws) => {
        connections++;
        ws.on('message', (buf) => {
            const msg = root.lookupType('ProtoMessage').decode(buf);
            if (msg.payloadType === APP_AUTH_REQ) return ws.send(frame('ProtoOAApplicationAuthRes', APP_AUTH_RES, {}));
            if (msg.payloadType !== ACCOUNT_AUTH_REQ) return undefined;
            const { accessToken } = root.lookupType('ProtoOAAccountAuthReq').decode(msg.payload);
            shown.push(accessToken);
            if (accepts(accessToken)) return ws.send(frame('ProtoOAAccountAuthRes', ACCOUNT_AUTH_RES, { ctidTraderAccountId: 1 }));
            return ws.send(frame('ProtoOAErrorRes', ERROR_RES, { errorCode: 'CH_ACCESS_TOKEN_INVALID', description: 'Access token expired' }));
        });
    });
    return {
        shown,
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

function ctrader(port, tokens) {
    const cfg = {
        CTRADER_HOST: '127.0.0.1',
        CTRADER_PORT: port,
        CTRADER_ACCOUNT_MODE: 'DEMO',
        APP_ID: 'app-id',
        APP_SECRET: SECRET,
        DEMO_ACCOUNT_ID: '1',
        // the old way in: must no longer be what the sign-in uses
        ACCESS_TOKEN: 'never-used-directly',
        CTRADER_AUTH_TIMEOUT_MS: '5000',
        CTRADER_RECONNECT_BASE_MS: '50',
    };
    const svc = new CtraderService({ get: (k, d) => (cfg[k] !== undefined ? cfg[k] : d) }, { emit() {} }, tokens);
    const lines = [];
    const say = (m) => lines.push(String(m));
    svc.logger = { log: say, warn: say, debug() {}, error: say };
    return { svc, lines };
}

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

test('an expired token at sign-in: the token is renewed and the reconnect signs in with the new one', async () => {
    const b = await broker((token) => token === NEW.access);
    const h = harness({ answers: [granted(NEW)], clock: { get t() { return Date.now(); } } });
    const { svc, lines } = ctrader(b.port, h.svc);
    try {
        await svc.onModuleInit();
        await until(() => svc.isAuthorized, 3000, 'a sign-in with the renewed token');
        assert.deepEqual(b.shown, [OLD.access, NEW.access]);
        assert.equal(h.calls.length, 1);
        assert.equal(readStore(h.file).accessToken, NEW.access);
        assert.ok(lines.some((l) => /CH_ACCESS_TOKEN_INVALID/.test(l)), 'the rejection is still logged');
        for (const l of [...lines, ...h.lines]) for (const s of EVERY_SECRET) assert.ok(!l.includes(s), l);
    } finally {
        svc.onModuleDestroy();
        await b.close();
    }
});

test('a renewal that fails: the sign-in keeps being retried, the exchange is not', async () => {
    const b = await broker(() => false);
    const h = harness({ answers: [answer('', 500)], clock: { get t() { return Date.now(); } } });
    const { svc } = ctrader(b.port, h.svc);
    try {
        await svc.onModuleInit();
        await until(() => b.connections >= 4, 4000, 'four sign-in attempts');
        assert.equal(svc.isAuthorized, false);
        assert.equal(h.calls.length, 1, 'one exchange for all those rejections');
        assert.ok(b.shown.every((t) => t === OLD.access));
    } finally {
        svc.onModuleDestroy();
        await b.close();
    }
});

test('a session signed in with the old token signs in again once the token has been renewed', async () => {
    const b = await broker(() => true);
    const expiresAt = new Date(Date.now() + 4 * DAY).toISOString();
    const h = harness({
        store: { accessToken: OLD.access, refreshToken: OLD.refresh, expiresAt, refreshedAt: null },
        answers: [granted(NEW)],
        clock: { get t() { return Date.now(); } },
    });
    const { svc } = ctrader(b.port, h.svc);
    try {
        await svc.onModuleInit();
        await until(() => svc.isAuthorized, 3000, 'the first sign-in');
        assert.equal(svc.renewSessionIfTokenChanged(), false, 'same token: the session stays');
        assert.equal(await h.svc.check(), true); // four days left: the timer renews it
        // the heartbeat tick (every 10 s) is what notices; called here instead of waiting for it
        assert.equal(svc.renewSessionIfTokenChanged(), true);
        assert.equal(svc.isAuthorized, false);
        await until(() => svc.isAuthorized, 3000, 'the sign-in with the new token');
        assert.deepEqual(b.shown, [OLD.access, NEW.access]);
        await sleep(100);
        assert.equal(svc.renewSessionIfTokenChanged(), false);
        assert.equal(b.connections, 2);
    } finally {
        svc.onModuleDestroy();
        await b.close();
    }
});

test('the account balance is asked for with the token service\'s token, not ACCESS_TOKEN', async () => {
    const asked = [];
    globalThis.fetch = async (url) => {
        asked.push(new URL(url));
        return { ok: true, status: 200, json: async () => ({ data: [{ accountId: 7, balance: 1234567, moneyDigits: 2, leverageInCents: 50000 }] }) };
    };
    try {
        const o = Object.create(AccountService.prototype);
        o.logger = { log() {}, warn() {}, error() {}, debug() {} };
        o.cache = null;
        o.config = { get: (k, d) => (k === 'ACCESS_TOKEN' ? 'from-the-environment' : d) };
        o.ctrader = { isAuthorized: true, activeAccountId: 7 };
        o.tokens = { accessToken: NEW.access };
        const s = await o.summary(0);
        assert.equal(s.available, true);
        assert.equal(s.balance, 12345.67);
        assert.equal(asked.length, 1);
        assert.equal(asked[0].searchParams.get('access_token'), NEW.access);
    } finally {
        globalThis.fetch = noNetwork;
    }
});

test('Telegram: a renewal is a plain message, a failure a warning, both safe as HTML', async () => {
    const o = Object.create(TelegramService.prototype);
    const out = [];
    o.sendMessage = async (text) => out.push(text);
    await o.onCtraderToken({ kind: 'refreshed', reason: 'expiry', expiresAt: null, message: 'cTrader access token renewed' });
    await o.onCtraderToken({ kind: 'refresh_failed', reason: 'sign-in', expiresAt: null, message: 'could not be renewed: <html> & more' });
    assert.equal(out[0], 'cTrader access token renewed');
    assert.match(out[1], /could not be renewed: &lt;html&gt; &amp; more$/);
    assert.notEqual(out[1], 'could not be renewed: &lt;html&gt; &amp; more', 'the warning prefix of notifyError');
});
