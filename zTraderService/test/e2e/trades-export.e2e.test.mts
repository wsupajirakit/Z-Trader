/**
 * GET /api/dashboard/trades/export: the whole of a filter of the trade log as a file.
 *
 *  - it follows the days and the instruments of the filter, and holds every trade of it, not a page
 *  - each trade carries why it was opened, its reviews and what closed it; the cancelled orders of
 *    the filter come with why they were sent and why they were cancelled
 *  - the broker's raw payload, account ids and secret-looking settings never leave
 *  - CSV: one flat row a trade, quoted where it must be; the file is named after the filter
 *  - a viewer may use it (as the list); nobody may signed out; more than 5,000 trades are cut and said
 */
import { after, before, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import request from 'supertest';
import { ADMIN, API_KEY, startApp, type TestApp } from './helpers/app.mts';

let t: TestApp;
before(async () => {
    t = await startApp();
});
after(async () => {
    await t.close();
});

type Agent = ReturnType<typeof request.agent>;
const PASSWORD = 'Viewer-Pass-13579';
async function viewer(): Promise<Agent> {
    const agent = request.agent(t.server);
    await agent.post('/api/auth/login').send({ username: 'viewer1', password: PASSWORD }).expect(200);
    return agent;
}

const DAY = 86_400_000;
const D1 = Date.parse('2026-12-01T00:00:00.000Z');
const SECRETS = ['sk-made-up-api-key-0001', 'bot-token-made-up-0002', '9911223'];

const tradeRow = (positionId: number, openedAt: number, over: object = {}) => ({
    positionId,
    symbol: 'XAUUSD',
    symbolId: 41,
    side: 'BUY',
    lots: 0.02,
    digits: 2,
    entry: 4000,
    openedAt: new Date(openedAt),
    status: 'CLOSED',
    closedAt: new Date(openedAt + 3_600_000),
    closePrice: 4010,
    closeReason: 'TP',
    closedLots: 0.02,
    closeDealIds: [positionId],
    grossUsd: 20,
    commissionUsd: -0.5,
    swapUsd: 0,
    netUsd: 19.5,
    ...over,
});
const orderRecord = (uuid: string, over: object = {}) => ({
    uuid,
    symbol: 'XAUUSD',
    volume: 0.02,
    orderType: 'LIMIT',
    side: 'BUY',
    price: 4000,
    stopLoss: 3995,
    takeProfit: 4010,
    status: 'FILLED',
    mode: 'intraday',
    engine: 'ta',
    strategy: 'GOLD_AI',
    reason: 'Pullback to the range edge, "clean" retest',
    playbookRef: 'intraday #1',
    confidence: 6,
    riskProfile: 'Port $100',
    // what must never leave
    rawResponse: { ctidTraderAccountId: 9911223, position: { positionId: 1 } },
    context: {
        config: {
            account_mode: 'DEMO',
            risk: { risk_usd_per_trade: 6 },
            ai: { mode_effective: 'assist', model: 'gemini-3.5-flash' },
            overrides: { GOLD_MAX_LOT: '1', GEMINI_API_KEY: SECRETS[0], TELEGRAM_BOT_TOKEN: SECRETS[1] },
        },
        guards: { open_positions: 0 },
        base_decision: { order_type: 'LIMIT', entry: 4000, sl: 3995, tp1: 4010, reason: 'pullback' },
        ai_answer: { verdict: 'CONFIRM', confidence: 7, reason: 'trend intact' },
        sizing: { risk_usd: 6, lots: 0.02 },
    },
    createdAt: new Date(D1),
    updatedAt: new Date(D1),
    ...over,
});

describe('GET /api/dashboard/trades/export', () => {
    before(async () => {
        await t.resetData();
        await t.get<any>('users/users.service.js#UsersService').create({
            username: 'viewer1',
            name: 'viewer',
            role: 'viewer',
            password: PASSWORD,
            mustChangePassword: false,
        });
        // 250 gold trades on 1 Dec (more than a page of 200), 3 euro trades on 2 Dec, 1 gold trade on 5 Dec
        const rows: object[] = [];
        for (let i = 0; i < 250; i++)
            rows.push(tradeRow(1000 + i, D1 + i * 60_000, i === 0 ? { orderUuid: 'gold-intraday-first' } : {}));
        for (let i = 0; i < 3; i++)
            rows.push(tradeRow(2000 + i, D1 + DAY + i * 60_000, { symbol: 'EURUSD', symbolId: 1, digits: 5 }));
        rows.push(
            tradeRow(3000, D1 + 4 * DAY, {
                status: 'OPEN',
                closedAt: undefined,
                closePrice: undefined,
                closeReason: undefined,
                netUsd: 0,
                grossUsd: 0,
            }),
        );
        await t.collection('trades').insertMany(rows);
        await t.collection('orders').insertMany([
            orderRecord('gold-intraday-first', {
                positionId: 1000,
                reviews: [
                    {
                        at: new Date(D1 + 600_000),
                        kind: 'position',
                        trigger: 'gave_back',
                        why: 'gave back half of +1.2R',
                        action: 'TIGHTEN',
                        new_stop: 4002,
                        confidence: 7,
                        reason: 'Momentum is fading',
                        applied: true,
                    },
                ],
            }),
            // found by its position alone: the row carries no order id
            orderRecord('gold-intraday-second', { positionId: 1001, playbookRef: 'intraday #2' }),
            // cancelled before they filled: one in the range, one outside it
            orderRecord('gold-swing-cancelled', {
                status: 'CANCELLED',
                positionId: null,
                mode: 'swing',
                cancelReason: 'the loop is off, so nobody is watching this order',
                cancelledAt: new Date(D1 + 7_200_000),
                createdAt: new Date(D1 + 3_600_000),
            }),
            orderRecord('gold-swing-cancelled-later', {
                status: 'CANCELLED',
                positionId: null,
                mode: 'swing',
                cancelReason: 'stale',
                createdAt: new Date(D1 + 9 * DAY),
            }),
        ]);
    });

    it('the whole filter, not a page: every trade opened in the days, with the totals of the trade log', async () => {
        const v = await viewer();
        const res = await v.get(`/api/dashboard/trades/export?from=${D1}&to=${D1 + DAY}`).expect(200);
        assert.match(String(res.headers['content-type']), /application\/json/);
        assert.equal(
            res.headers['content-disposition'],
            'attachment; filename="ztrader-trades_2026-12-01_2026-12-01_all-symbols.json"',
        );
        assert.equal(res.headers['x-export-rows'], '250');
        assert.equal(res.headers['x-export-truncated'], 'false');
        const doc = res.body;
        assert.equal(doc.export.kind, 'ztrader.trade-log');
        assert.equal(
            doc.filter.in_words,
            'Trades opened from 2026-12-01 00:00 UTC up to 2026-12-02 00:00 UTC · every instrument',
        );
        assert.equal(doc.trades.length, 250, 'the list gives 200 a page; the export gives all of them');
        assert.equal(doc.counts.trades, 250);
        assert.equal(doc.counts.trades_truncated, false);
        // newest first, and the same totals and figures as the list of the same filter
        assert.equal(doc.trades[0].position_id, 1249);
        const listed = (await v.get(`/api/dashboard/trades?from=${D1}&to=${D1 + DAY}&cancelled=1`).expect(200)).body;
        assert.deepEqual(doc.summary, listed.summary);
        assert.deepEqual(doc.stats, listed.stats);
        assert.equal(doc.summary.closed, 250);
    });

    it('follows the instruments and the days of the filter', async () => {
        const v = await viewer();
        const eur = (await v.get('/api/dashboard/trades/export?symbol=eurusd').expect(200)).body;
        assert.deepEqual(
            eur.trades.map((x: { position_id: number }) => x.position_id),
            [2002, 2001, 2000],
        );
        assert.deepEqual(eur.filter.symbols, ['EURUSD']);
        assert.equal(eur.filter.in_words, 'Trades opened on any day · EURUSD');
        const both = await v
            .get(`/api/dashboard/trades/export?from=${D1 + DAY}&to=${D1 + 5 * DAY}&symbol=XAUUSD,EURUSD`)
            .expect(200);
        assert.equal(both.body.trades.length, 4);
        assert.equal(
            both.headers['content-disposition'],
            'attachment; filename="ztrader-trades_2026-12-02_2026-12-05_EURUSD+XAUUSD.json"',
        );
        const all = (await v.get('/api/dashboard/trades/export').expect(200)).body;
        assert.equal(all.trades.length, 254);
        assert.equal(all.trades[0].status, 'OPEN');
        assert.equal(all.trades[0].closed_at, null);
        await v.get('/api/dashboard/trades/export?format=xml').expect(400);
        await v.get('/api/dashboard/trades/export?symbol=a;b').expect(400);
    });

    it('a trade carries why it was opened, its reviews and what closed it; an order is found by its id or by its position', async () => {
        const v = await viewer();
        const doc = (await v.get(`/api/dashboard/trades/export?from=${D1}&to=${D1 + DAY}`).expect(200)).body;
        const byId = new Map<number, any>(
            (doc.trades as Array<{ position_id: number }>).map((x) => [x.position_id, x]),
        );
        const first = byId.get(1000);
        assert.equal(first.close_reason, 'TP');
        assert.equal(first.why.recorded, true);
        assert.equal(first.why.decided.playbook, 'intraday #1');
        assert.equal(first.why.decided.reason, 'Pullback to the range edge, "clean" retest');
        assert.equal(first.why.rule.reason, 'pullback');
        assert.equal(first.why.ai.verdict, 'CONFIRM');
        assert.equal(first.why.sizing.risk_usd, 6);
        assert.equal(first.why.settings.risk_profile, 'Port $100');
        assert.equal(first.why.reviews.length, 1);
        assert.equal(first.why.reviews[0].action, 'TIGHTEN');
        assert.equal(first.why.reviews[0].reason, 'Momentum is fading');
        assert.equal(first.initial_stop, 3995);
        assert.equal(first.r_multiple, 2);
        assert.equal(first.round_config.risk.risk_usd_per_trade, 6);
        assert.equal(byId.get(1001).why.decided.playbook, 'intraday #2');
        assert.equal(byId.get(1002).why.recorded, false, 'a trade with no order record of the bot says so');
    });

    it('the cancelled orders of the filter come with why they were sent and why they were cancelled', async () => {
        const v = await viewer();
        const doc = (await v.get(`/api/dashboard/trades/export?from=${D1}&to=${D1 + DAY}`).expect(200)).body;
        assert.equal(doc.cancelled_orders.length, 1);
        assert.equal(doc.counts.cancelled_orders, 1);
        const c = doc.cancelled_orders[0];
        assert.equal(c.order_uuid, 'gold-swing-cancelled');
        assert.equal(c.cancel_reason, 'the loop is off, so nobody is watching this order');
        assert.equal(c.cancelled_at, new Date(D1 + 7_200_000).toISOString());
        assert.equal(c.why.decided.playbook, 'intraday #1');
        assert.equal((await v.get('/api/dashboard/trades/export').expect(200)).body.cancelled_orders.length, 2);
    });

    it('nothing forbidden leaves: no raw broker payload, no account id, no secret-looking setting, in JSON or CSV', async () => {
        const v = await viewer();
        for (const format of ['json', 'csv']) {
            const res = await v.get(`/api/dashboard/trades/export?format=${format}`).expect(200);
            const text = format === 'json' ? JSON.stringify(res.body) : res.text;
            for (const s of SECRETS) assert.ok(!text.includes(s), `${format}: ${s} left the server`);
            for (const name of [
                'rawResponse',
                'ctidTraderAccountId',
                'GEMINI_API_KEY',
                'TELEGRAM_BOT_TOKEN',
                'closeDealIds',
            ]) {
                assert.ok(!text.includes(name), `${format}: ${name} left the server`);
            }
        }
        // what is not secret is there: the saved settings of the round, without the secret-looking ones
        const doc = (await v.get(`/api/dashboard/trades/export?from=${D1}&to=${D1 + 60_000}`).expect(200)).body;
        assert.deepEqual(doc.trades[0].round_config.overrides, { GOLD_MAX_LOT: '1' });
    });

    it('CSV: a header and one row a trade, quoted where it must be, saved under the name of the filter', async () => {
        const v = await viewer();
        const res = await v
            .get(`/api/dashboard/trades/export?format=csv&from=${D1}&to=${D1 + DAY}&symbol=XAUUSD`)
            .expect(200);
        assert.match(String(res.headers['content-type']), /^text\/csv; charset=utf-8/);
        assert.equal(
            res.headers['content-disposition'],
            'attachment; filename="ztrader-trades_2026-12-01_2026-12-01_XAUUSD.csv"',
        );
        assert.equal(res.headers['x-export-rows'], '250');
        const lines = res.text.split('\r\n');
        assert.equal(lines.length, 252, 'the header, 250 trades, and the end of the last line');
        assert.match(lines[0], /^position_id,symbol,side,lots,status,opened_at,closed_at,entry,/);
        assert.match(
            lines[0],
            /,mode,strategy,playbook,confidence,ai_verdict,session,risk_usd,initial_stop,r_multiple,reviews,risk_profile,order_uuid,reason$/,
        );
        const first = lines.find((l) => l.startsWith('1000,'))!;
        assert.match(
            first,
            /^1000,XAUUSD,BUY,0\.02,CLOSED,2026-12-01T00:00:00\.000Z,2026-12-01T01:00:00\.000Z,4000,,,4010,TP,20,-0\.5,0,19\.5,intraday,,intraday #1,6,CONFIRM,,6,3995,2,1,Port \$100,gold-intraday-first,"Pullback to the range edge, ""clean"" retest"$/,
        );
    });

    it('a viewer may use it, as the list; nobody signed out, and not the machine key', async () => {
        await request(t.server).get('/api/dashboard/trades/export').expect(401);
        await request(t.server).get('/api/dashboard/trades/export').set('x-api-key', API_KEY).expect(401);
        const admin = request.agent(t.server);
        await admin.post('/api/auth/login').send(ADMIN).expect(200);
        await admin.get('/api/dashboard/trades/export?format=csv').expect(200);
    });

    it('more than 5,000 trades: the newest 5,000, and the export says it was cut', async () => {
        const rows: object[] = [];
        const far = Date.parse('2026-11-01T00:00:00.000Z');
        for (let i = 0; i < 5_001; i++)
            rows.push(tradeRow(100_000 + i, far + i * 1_000, { symbol: 'GBPUSD', symbolId: 2, digits: 5 }));
        await t.collection('trades').insertMany(rows);
        const v = await viewer();
        const res = await v.get('/api/dashboard/trades/export?symbol=GBPUSD').expect(200);
        assert.equal(res.headers['x-export-truncated'], 'true');
        assert.equal(res.headers['x-export-rows'], '5000');
        assert.equal(res.body.trades.length, 5_000);
        assert.equal(res.body.counts.trades_truncated, true);
        assert.equal(res.body.counts.row_limit, 5_000);
        assert.equal(res.body.trades[0].position_id, 105_000, 'the newest is kept');
        assert.equal(res.body.trades.at(-1).position_id, 100_001, 'the oldest is the one cut');
        // the figures are still those of the whole filter
        assert.equal(res.body.summary.closed, 5_001);
    });
});
