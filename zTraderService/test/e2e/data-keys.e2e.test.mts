/**
 * Read-only data keys (/api/data-keys, admin) and the research routes they open (/api/research/*).
 *
 *  - a key is made by an admin, shown once, stored as a hash; no list, audit row or log line has it
 *  - it reads the research routes: the trade log export, the reasons and reviews of an order, the
 *    cancelled orders, the "why no trade" tally, the round archive; with the forbidden fields left out
 *  - it reads nothing else: shown to any other route it is refused, and the refusal is logged
 *  - no key, a wrong key, an expired or a revoked one: refused; the machine key and a browser
 *    session do not open the research routes either
 *  - 60 requests a minute per key; every use leaves one audit row (key id, route, status)
 * The HTTPS rule (behind a proxy) is in data-keys-https.e2e.test.mts: it needs another TRUST_PROXY.
 */
import { after, before, beforeEach, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import request from 'supertest';
import { ADMIN, API_KEY, startApp, type TestApp } from './helpers/app.mts';

let t: TestApp;
before(async () => {
    t = await startApp();
    captureLogs();
});
after(async () => {
    await t.close();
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

const keysService = () => t.get<Record<string, any>>('data-keys/data-keys.service.js#DataKeysService');
const audit = async () =>
    (await t.get<any>('audit/audit.service.js#AuditService').list(200)).items as Array<Record<string, any>>;

const logged: string[] = [];
function captureLogs() {
    const sink = (m: unknown) => void logged.push(String(m));
    Object.defineProperty(keysService(), 'logger', {
        value: { log: sink, warn: sink, error: sink, debug: sink, verbose: sink },
        configurable: true,
    });
}

async function fresh() {
    await t.resetData();
    const users = t.get<any>('users/users.service.js#UsersService');
    for (const role of ['viewer', 'operator', 'demo']) {
        await users.create({ username: `${role}1`, name: role, role, password: PASSWORD, mustChangePassword: false });
    }
    keysService().used.clear();
    keysService().now = Date.now;
    logged.length = 0;
}

/** a new key, as the admin gets it: the one time the key itself is in an answer */
async function newKey(label = 'Laptop', body: object = {}): Promise<{ key: string; id: string }> {
    const a = await admin();
    const res = await a.agent
        .post('/api/data-keys')
        .set('x-csrf-token', a.csrf)
        .send({ label, ...body })
        .expect(201);
    return { key: res.body.key as string, id: res.body.id as string };
}
const withKey = (key: string) => ({
    get: (path: string) => request(t.server).get(path).set('Authorization', `Bearer ${key}`),
});
/** the audit log is written when the answer has gone out: give it a moment */
const settle = () => new Promise((r) => setTimeout(r, 60));

const D1 = Date.parse('2026-12-01T00:00:00.000Z');
const SECRETS = ['sk-made-up-api-key-0001', '9911223'];
async function seedTrades() {
    await t.collection('trades').insertMany([
        {
            positionId: 1000,
            symbol: 'XAUUSD',
            symbolId: 41,
            side: 'BUY',
            lots: 0.02,
            digits: 2,
            entry: 4000,
            openedAt: new Date(D1),
            status: 'CLOSED',
            closedAt: new Date(D1 + 3_600_000),
            closePrice: 4010,
            closeReason: 'TP',
            closedLots: 0.02,
            closeDealIds: [1],
            grossUsd: 20,
            commissionUsd: -0.5,
            swapUsd: 0,
            netUsd: 19.5,
            orderUuid: 'gold-intraday-1',
        },
    ]);
    const record = (uuid: string, over: object) => ({
        uuid,
        symbol: 'XAUUSD',
        volume: 0.02,
        orderType: 'LIMIT',
        side: 'BUY',
        price: 4000,
        stopLoss: 3995,
        takeProfit: 4010,
        mode: 'intraday',
        reason: 'Pullback to the range edge',
        playbookRef: 'intraday #1',
        rawResponse: { ctidTraderAccountId: 9911223 },
        context: {
            config: { overrides: { GOLD_MAX_LOT: '1', GEMINI_API_KEY: SECRETS[0] } },
            guards: { accountId: 9911223 },
        },
        reviews: [
            {
                at: new Date(D1 + 600_000),
                kind: 'position',
                trigger: 'gave_back',
                action: 'TIGHTEN',
                reason: 'Momentum is fading',
                applied: true,
            },
        ],
        createdAt: new Date(D1),
        updatedAt: new Date(D1),
        ...over,
    });
    await t.collection('orders').insertMany([
        record('gold-intraday-1', { positionId: 1000, status: 'FILLED' }),
        record('gold-swing-cancelled', {
            positionId: null,
            status: 'CANCELLED',
            cancelReason: 'the loop is off, so nobody is watching this order',
            cancelledAt: new Date(D1 + 7_200_000),
        }),
    ]);
}

describe('data keys: made by an admin, shown once', () => {
    beforeEach(fresh);

    it('creating needs admin; the key is in that one answer and nowhere after: not in the list, the record, the audit log or a log line', async () => {
        const op = await login('operator1', PASSWORD);
        await op.agent.post('/api/data-keys').set('x-csrf-token', op.csrf).send({ label: 'Laptop' }).expect(403);
        await op.agent.get('/api/data-keys').expect(403);

        const a = await admin();
        const made = await a.agent
            .post('/api/data-keys')
            .set('x-csrf-token', a.csrf)
            .send({ label: 'Laptop' })
            .expect(201);
        const key = made.body.key as string;
        assert.match(key, /^zt_data_[A-Za-z0-9_-]{43}$/);
        assert.equal(made.body.label, 'Laptop');
        assert.equal(made.body.state, 'active');
        assert.equal(made.body.prefix, `${key.slice(0, 14)}…`);
        assert.equal(made.body.createdBy, ADMIN.username);
        // 90 days unless said otherwise
        const days = (Date.parse(made.body.expiresAt as string) - Date.now()) / 86_400_000;
        assert.ok(days > 89.9 && days < 90.1, `expires in ${days} days`);

        const secret = key.slice('zt_data_'.length);
        const listed = (await a.agent.get('/api/data-keys').expect(200)).body;
        assert.equal(listed.length, 1);
        assert.equal(listed[0].lastUsedAt, null);
        assert.ok(!('key' in listed[0]) && !('hash' in listed[0]));
        const stored = (await t.collection('data_keys').findOne({}))!;
        assert.match(String(stored.hash), /^[a-f0-9]{64}$/, 'a SHA-256, not the key');
        for (const text of [JSON.stringify(listed), JSON.stringify(stored), JSON.stringify(await audit()), ...logged]) {
            assert.ok(!text.includes(secret), 'the key is somewhere it must not be');
        }
        const row = (await audit()).find((r) => r.action === 'data_key.create')!;
        assert.equal(row.success, true);
        assert.equal(row.target, 'Laptop');
        assert.equal(row.detail.id, made.body.id);
    });

    it('the expiry can be set, within a year; a label is needed', async () => {
        const a = await admin();
        const post = (body: object) => a.agent.post('/api/data-keys').set('x-csrf-token', a.csrf).send(body);
        const week = await post({ label: 'One week', expiresInDays: 7 }).expect(201);
        const days = (Date.parse(week.body.expiresAt as string) - Date.now()) / 86_400_000;
        assert.ok(days > 6.9 && days < 7.1);
        await post({ label: 'Too long', expiresInDays: 366 }).expect(400);
        await post({ label: 'Zero', expiresInDays: 0 }).expect(400);
        await post({ label: '' }).expect(400);
        await post({}).expect(400);
        await post({ label: 'Extra', scope: 'everything' }).expect(400);
        assert.equal(await t.collection('data_keys').countDocuments({}), 1);
    });

    it('a revoked key stops working at once and stays in the list as revoked', async () => {
        await seedTrades();
        const { key, id } = await newKey();
        await withKey(key).get('/api/research/trades/export').expect(200);
        const a = await admin();
        const gone = await a.agent.delete(`/api/data-keys/${id}`).set('x-csrf-token', a.csrf).expect(200);
        assert.equal(gone.body.state, 'revoked');
        const refused = await withKey(key).get('/api/research/trades/export').expect(401);
        assert.equal(refused.body.message, 'This data key was revoked');
        assert.equal((await a.agent.get('/api/data-keys').expect(200)).body[0].state, 'revoked');
        assert.ok((await audit()).some((r) => r.action === 'data_key.revoke' && r.success && r.detail.id === id));
        // revoking again changes nothing; an unknown id is said to be unknown
        await a.agent.delete(`/api/data-keys/${id}`).set('x-csrf-token', a.csrf).expect(200);
        await a.agent.delete('/api/data-keys/64b0000000000000000000ff').set('x-csrf-token', a.csrf).expect(404);
        await (await login('operator1', PASSWORD)).agent.delete(`/api/data-keys/${id}`).expect(403);
    });

    it('the demo role may press the buttons: no key is made and none is revoked', async () => {
        const { key, id } = await newKey();
        const d = await login('demo1', PASSWORD);
        const made = await d.agent
            .post('/api/data-keys')
            .set('x-csrf-token', d.csrf)
            .send({ label: 'Demo' })
            .expect(201);
        assert.equal(made.body.simulated, true);
        assert.ok(!('key' in made.body));
        const gone = await d.agent.delete(`/api/data-keys/${id}`).set('x-csrf-token', d.csrf).expect(200);
        assert.equal(gone.body.simulated, true);
        assert.equal(await t.collection('data_keys').countDocuments({}), 1);
        await withKey(key).get('/api/research/why-no-trade').expect(200);
    });
});

describe('what a data key reads', () => {
    beforeEach(async () => {
        await fresh();
        await seedTrades();
    });

    it('the export of the trade log, as JSON and as CSV, with the forbidden fields left out', async () => {
        const { key } = await newKey();
        const json = await withKey(key)
            .get(`/api/research/trades/export?from=${D1}&to=${D1 + 86_400_000}&symbol=XAUUSD`)
            .expect(200);
        assert.equal(
            json.headers['content-disposition'],
            'attachment; filename="ztrader-trades_2026-12-01_2026-12-01_XAUUSD.json"',
        );
        assert.equal(json.body.trades.length, 1);
        assert.equal(json.body.trades[0].why.decided.playbook, 'intraday #1');
        assert.equal(json.body.trades[0].why.reviews[0].action, 'TIGHTEN');
        assert.equal(json.body.cancelled_orders[0].cancel_reason, 'the loop is off, so nobody is watching this order');
        assert.deepEqual(json.body.trades[0].round_config.overrides, { GOLD_MAX_LOT: '1' });
        const csv = await withKey(key).get('/api/research/trades/export?format=csv').expect(200);
        assert.match(String(csv.headers['content-type']), /^text\/csv/);
        assert.match(csv.text, /^position_id,symbol,/);
        assert.match(csv.text, /\r\n1000,XAUUSD,BUY,/);
        for (const text of [JSON.stringify(json.body), csv.text]) {
            for (const s of [...SECRETS, 'rawResponse', 'ctidTraderAccountId', 'GEMINI_API_KEY', 'accountId']) {
                assert.ok(!text.includes(s), `${s} left the server`);
            }
        }
        // the same document as the dashboard gives a signed-in user
        const a = await admin();
        const same = (
            await a.agent.get(`/api/dashboard/trades/export?from=${D1}&to=${D1 + 86_400_000}&symbol=XAUUSD`).expect(200)
        ).body;
        assert.deepEqual(json.body.trades, same.trades);
    });

    it('the reasons and reviews of an order, the cancelled orders, the tally and the archive', async () => {
        const { key } = await newKey();
        const k = withKey(key);
        const why = (await k.get('/api/research/trades/1000/why').expect(200)).body;
        assert.equal(why.recorded, true);
        assert.equal(why.decided.reason, 'Pullback to the range edge');
        assert.equal(why.reviews.length, 1);
        assert.ok(!JSON.stringify(why).includes('9911223'), 'the account id a guard stored does not leave');
        const order = (await k.get('/api/research/orders/gold-swing-cancelled/why').expect(200)).body;
        assert.equal(order.order_uuid, 'gold-swing-cancelled');
        await k.get('/api/research/orders/bad%20id/why').expect(400);
        assert.equal((await k.get('/api/research/trades/424242/why').expect(200)).body.recorded, false);

        const cancelled = (await k.get(`/api/research/cancelled-orders?from=${D1}`).expect(200)).body;
        assert.equal(cancelled.count, 1);
        assert.equal(cancelled.cancelled_orders[0].order_uuid, 'gold-swing-cancelled');
        assert.equal(cancelled.filter.in_words, 'Trades opened from 2026-12-01 00:00 UTC · every instrument');

        const tally = (await k.get('/api/research/why-no-trade?day=2026-12-01').expect(200)).body;
        assert.equal(typeof tally.today, 'string');
        assert.ok(Array.isArray(tally.days));
        await k.get('/api/research/why-no-trade?day=yesterday').expect(400);

        const dir = join(process.env.GOLD_ARCHIVE_DIR!, 'swing');
        mkdirSync(dir, { recursive: true });
        writeFileSync(
            join(dir, '20261201_090000_swing.json'),
            JSON.stringify({
                saved_at: '2026-12-01T02:00:00.000Z',
                mode: 'swing',
                decision: { action: 'NO_TRADE' },
                context: {
                    config: { account_mode: 'DEMO', overrides: { GOLD_MAX_LOT: '1', TELEGRAM_BOT_TOKEN: SECRETS[0] } },
                },
                accountId: 9911223,
            }),
        );
        const rounds = (await k.get('/api/research/archive?mode=swing&limit=5').expect(200)).body;
        assert.ok(JSON.stringify(rounds).includes('20261201_090000_swing.json'));
        const round = await k.get('/api/research/archive/swing/20261201_090000_swing.json').expect(200);
        const text = JSON.stringify(round.body);
        assert.ok(text.includes('NO_TRADE'));
        assert.ok(text.includes('GOLD_MAX_LOT'));
        for (const s of [...SECRETS, 'TELEGRAM_BOT_TOKEN', 'accountId'])
            assert.ok(!text.includes(s), `${s} left the server`);
        const missing = await k.get('/api/research/archive/swing/20200101_000000_swing.json').expect(404);
        assert.ok(!JSON.stringify(missing.body).includes(process.env.GOLD_ARCHIVE_DIR!), 'no path in the answer');
        await k.get('/api/research/archive/swing/..%2F..%2Fetc%2Fpasswd').expect(400);
    });

    it('every use leaves one audit row with the key id, the route and the status, and marks the key as used; the key is in none of it', async () => {
        const { key, id } = await newKey();
        await withKey(key).get('/api/research/trades/export?format=csv').expect(200);
        await withKey(key).get('/api/research/why-no-trade?day=nope').expect(400);
        await settle();
        const uses = (await audit()).filter((r) => r.action === 'data_key.use');
        assert.equal(uses.length, 2);
        const ok = uses.find((r) => r.target === 'GET /api/research/trades/export')!;
        assert.deepEqual(ok.detail, { id, label: 'Laptop', status: 200 });
        assert.equal(ok.success, true);
        assert.equal(ok.actor, null);
        const bad = uses.find((r) => r.target === 'GET /api/research/why-no-trade')!;
        assert.equal(bad.detail.status, 400);
        assert.equal(bad.success, false);
        const a = await admin();
        const listed = (await a.agent.get('/api/data-keys').expect(200)).body;
        assert.ok(listed[0].lastUsedAt, 'last used is shown to the admin');
        const secret = key.slice('zt_data_'.length);
        for (const text of [JSON.stringify(await audit()), ...logged]) assert.ok(!text.includes(secret));
    });
});

describe('what a data key does not open, and what does not open the research routes', () => {
    beforeEach(async () => {
        await fresh();
        await seedTrades();
    });

    it('no key, something that is not a key, an unknown key: refused, and nothing is read', async () => {
        const anon = await request(t.server).get('/api/research/trades/export').expect(401);
        assert.equal(anon.headers['www-authenticate'], 'Bearer');
        assert.ok(!('trades' in anon.body));
        await request(t.server)
            .get('/api/research/trades/export')
            .set('Authorization', 'Bearer something-else')
            .expect(401);
        await request(t.server)
            .get('/api/research/trades/export')
            .set('Authorization', 'Bearer zt_data_short')
            .expect(401);
        const unknown = `zt_data_${'A'.repeat(43)}`;
        const res = await withKey(unknown).get('/api/research/trades/export').expect(401);
        assert.equal(res.body.message, 'Invalid data key');
        assert.ok(logged.some((l) => /refused on GET \/api\/research\/trades\/export: not a known key/.test(l)));
        for (const l of logged) assert.ok(!l.includes('A'.repeat(43)), 'the refusal is logged without the key');
    });

    it('the machine key and a browser session do not open a research route', async () => {
        await request(t.server).get('/api/research/trades/export').set('x-api-key', API_KEY).expect(401);
        const a = await admin();
        await a.agent.get('/api/research/trades/export').expect(401);
        // the machine key as a bearer is not a data key either
        await request(t.server)
            .get('/api/research/trades/export')
            .set('Authorization', `Bearer ${API_KEY}`)
            .expect(401);
    });

    it('an expired key is refused, with an audit row that names it', async () => {
        const { key, id } = await newKey('Old laptop', { expiresInDays: 1 });
        await withKey(key).get('/api/research/why-no-trade').expect(200);
        keysService().now = () => Date.now() + 2 * 86_400_000;
        const res = await withKey(key).get('/api/research/why-no-trade').expect(401);
        assert.equal(res.body.message, 'This data key has expired');
        const row = (await audit()).find((r) => r.action === 'data_key.refused')!;
        assert.deepEqual(row.detail, { id, label: 'Old laptop', reason: 'expired' });
        assert.equal(row.target, 'GET /api/research/why-no-trade');
        const a = await admin();
        assert.equal((await a.agent.get('/api/data-keys').expect(200)).body[0].state, 'expired');
    });

    it('on every other route the key is refused, read or write, with or without a session beside it', async () => {
        const { key, id } = await newKey();
        const bearer = { Authorization: `Bearer ${key}` };
        const reads = [
            '/api/dashboard/status',
            '/api/dashboard/trades',
            '/api/dashboard/trades/export',
            '/api/dashboard/settings',
            '/api/dashboard/account',
            '/api/users',
            '/api/audit',
            '/api/auth/me',
            '/api/auth/sessions',
            '/api/ctrader-accounts',
            '/api/data-keys',
            '/api/risk-profiles',
            '/api/actor/state',
            '/gold/status',
            '/history',
        ];
        for (const path of reads) {
            const res = await request(t.server).get(path).set(bearer);
            assert.equal(res.status, 403, `GET ${path} answered ${res.status}`);
            assert.equal(res.body.message, 'A data key reads the research routes only');
        }
        const writes: Array<[string, object]> = [
            ['/api/dashboard/automate', { enabled: true }],
            ['/api/dashboard/settings', { max_lot: 5 }],
            ['/api/dashboard/run', { mode: 'swing' }],
            ['/api/ctrader-accounts/activate', { target: 'environment' }],
            ['/api/data-keys', { label: 'Another' }],
            ['/api/users', { username: 'x' }],
            ['/api/auth/login', ADMIN],
            ['/orders', { uuid: 'x' }],
            ['/gold/automate', { enabled: true }],
        ];
        for (const [path, body] of writes) {
            const res = await request(t.server).post(path).set(bearer).send(body);
            assert.equal(res.status, 403, `POST ${path} answered ${res.status}`);
        }
        // not with the machine key beside it, and not with an admin's session beside it
        await request(t.server)
            .post('/gold/automate')
            .set(bearer)
            .set('x-api-key', API_KEY)
            .send({ enabled: true })
            .expect(403);
        const a = await admin();
        await a.agent.get('/api/dashboard/status').set(bearer).expect(403);
        await a.agent
            .post('/api/dashboard/automate')
            .set(bearer)
            .set('x-csrf-token', a.csrf)
            .send({ enabled: true })
            .expect(403);
        assert.equal(t.get<any>('gold/gold-automate.service.js#GoldAutomateService').isEnabled(), false);
        assert.equal(await t.collection('data_keys').countDocuments({}), 1);
        // a research route answers reads only: there is nothing to write to
        await request(t.server).post('/api/research/trades/export').set(bearer).send({}).expect(404);
        await request(t.server).delete('/api/research/trades/1000/why').set(bearer).expect(404);

        // said in the log, without the key; a known key leaves an audit row too
        assert.ok(
            logged.some(
                (l) =>
                    l ===
                    'data key "Laptop" refused on POST /api/dashboard/automate: a data key reads the research routes only',
            ),
        );
        const secret = key.slice('zt_data_'.length);
        for (const l of logged) assert.ok(!l.includes(secret));
        const refusals = (await audit()).filter((r) => r.action === 'data_key.refused');
        assert.ok(refusals.length >= reads.length + writes.length);
        assert.ok(refusals.every((r) => r.detail.id === id && r.detail.reason === 'not a research route'));
        assert.ok(!JSON.stringify(refusals).includes(secret));
    });

    it('60 requests a minute per key: the 61st waits, another key is not held back, and the next minute starts again', async () => {
        const { key, id } = await newKey();
        const other = await newKey('Second laptop');
        const t0 = Date.now();
        keysService().now = () => t0;
        for (let i = 0; i < 60; i++) await withKey(key).get('/api/research/why-no-trade').expect(200);
        const over = await withKey(key).get('/api/research/why-no-trade').expect(429);
        assert.equal(over.body.message, 'This data key may make 60 requests a minute');
        assert.equal(over.headers['retry-after'], '60');
        await withKey(other.key).get('/api/research/why-no-trade').expect(200);
        keysService().now = () => t0 + 61_000;
        await withKey(key).get('/api/research/why-no-trade').expect(200);
        const row = (await audit()).find((r) => r.action === 'data_key.refused')!;
        assert.deepEqual(row.detail, { id, label: 'Laptop', reason: 'rate limit' });
    });

    it('no more than 20 keys work at a time', async () => {
        const a = await admin();
        for (let i = 0; i < 20; i++)
            await a.agent
                .post('/api/data-keys')
                .set('x-csrf-token', a.csrf)
                .send({ label: `Key ${i}` })
                .expect(201);
        const res = await a.agent
            .post('/api/data-keys')
            .set('x-csrf-token', a.csrf)
            .send({ label: 'One too many' })
            .expect(409);
        assert.match(String(res.body.message), /20 data keys are active already/);
    });
});
