/**
 * placeOrder for "enter with the break" STOP entries:
 *   - the market still below the level → a STOP order with an expiry
 *   - the market already through the level by a little → sent at market (a STOP on the wrong side
 *     of the market is rejected by the broker)
 *   - the market more than 25% of the SL distance past the level → skipped, not chased
 *   - one breakout trade (playbook "#2") per side per instrument per day; other playbooks are not limited
 *
 * Uses dist/ (no broker, no network): npm run build:api && node --test test/breakout-entry.test.js
 */
const { test } = require('node:test');
const assert = require('node:assert/strict');
const path = require('path');

const DIST = path.join(__dirname, '..', 'dist');
const { GoldAutomateService } = require(path.join(DIST, 'gold/gold-automate.service'));
const { INSTRUMENTS } = require(path.join(DIST, 'gold/domain/instruments'));
const { OrderSkipped } = require(path.join(DIST, 'gold/domain/domain-error'));

const EUR = INSTRUMENTS.EURUSD;
const quiet = { log() {}, warn() {}, error() {}, debug() {} };

function bot({ tick, tickAgeMs = 0, positions = [], orders = [] } = {}) {
    const o = Object.create(GoldAutomateService.prototype);
    o.logger = quiet;
    o.overrides = new Map();
    o.configService = { get: (k, d) => d };
    o.ticks = new Map();
    if (tick) o.ticks.set(EUR.key, { ...tick, at: Date.now() - tickAgeMs });
    o.scalpCount = new Map();
    o.breakoutDone = new Map();
    o.sentOrders = new Map();
    o.setups = new Map();
    o.placeChain = Promise.resolve();
    o.instruments = { active: EUR, swapOf: () => null };
    o.activity = { push() {} };
    o.engine = () => 'ta';
    const sent = [];
    const created = [];
    const cancelled = [];
    o.ctraderService = {
        getPositions: async () => ({ position: positions, order: orders }),
        cancelOrder: async (id) => cancelled.push(id),
    };
    o.ordersService = { createOrder: async (doc) => created.push(doc) };
    o.executionService = { executeOrder: async (params) => sent.push(params) };
    return { o, sent, created, cancelled };
}

const decision = (over = {}) => ({
    order_type: 'BUY_STOP',
    entry: 1.101,
    sl: 1.1,
    tp1: 1.1025,
    tp2: 1.1035,
    rr_tp1: 1.5,
    confidence: 7,
    size: 'half',
    valid_until_utc: new Date(Date.now() + 3_600_000).toISOString(),
    invalidation: '',
    playbook_ref: 'scalp #2',
    reason: 'test',
    analysis_summary: '',
    ...over,
});

test('market below the STOP level: a STOP order at the level, with its expiry', async () => {
    const { o, sent } = bot({ tick: { bid: 1.1, ask: 1.1002 } });
    const uuid = await o.placeOrder('scalp', decision(), null, EUR, 1);
    assert.match(uuid, /^gold-scalp-/);
    assert.equal(sent.length, 1);
    assert.equal(sent[0].orderType, 'STOP');
    assert.equal(sent[0].price, 1.101);
    assert.equal(sent[0].side, 'BUY');
    assert.ok(sent[0].expirationTimestamp > Date.now());
});

test('market a little past the STOP level: sent at market, no expiry on a market order', async () => {
    const { o, sent, created } = bot({ tick: { bid: 1.1011, ask: 1.1012 } }); // 0.0002 past, SL distance 0.001
    await o.placeOrder('scalp', decision(), null, EUR, 1);
    assert.equal(sent[0].orderType, 'MARKET');
    assert.equal(sent[0].price, 1.1012);
    assert.equal(sent[0].expirationTimestamp, undefined);
    assert.equal(created[0].orderType, 'MARKET');
    assert.equal(created[0].price, 1.1012);
});

test('market more than 25% of the SL distance past the level: skipped, not chased', async () => {
    const { o, sent } = bot({ tick: { bid: 1.1013, ask: 1.1014 } }); // 0.0004 past > 0.00025
    await assert.rejects(o.placeOrder('scalp', decision(), null, EUR, 1), (e) => e instanceof OrderSkipped && /not chasing/.test(e.message));
    assert.equal(sent.length, 0);
});

test('a stale tick cannot vouch for the market: the STOP goes out as a STOP', async () => {
    const { o, sent } = bot({ tick: { bid: 1.1011, ask: 1.1012 }, tickAgeMs: 10 * 60_000 });
    await o.placeOrder('scalp', decision(), null, EUR, 1);
    assert.equal(sent[0].orderType, 'STOP');
});

test('a SELL STOP mirrors it: bid through the level → market', async () => {
    const { o, sent } = bot({ tick: { bid: 1.0988, ask: 1.0989 } });
    await o.placeOrder('scalp', decision({ order_type: 'SELL_STOP', entry: 1.099, sl: 1.1, tp1: 1.0975 }), null, EUR, 1);
    assert.equal(sent[0].orderType, 'MARKET');
    assert.equal(sent[0].price, 1.0988);
    assert.equal(sent[0].side, 'SELL');
});

test('one breakout trade per side per day; the other side and other playbooks are not limited', async () => {
    const { o, sent, cancelled } = bot({ tick: { bid: 1.1, ask: 1.1002 } });
    await o.placeOrder('scalp', decision(), null, EUR, 1);
    await assert.rejects(
        o.placeOrder('scalp', decision({ entry: 1.1015, sl: 1.1005, tp1: 1.103 }), null, EUR, 1),
        (e) => e instanceof OrderSkipped && /already placed on the BUY side today/.test(e.message),
    );
    assert.equal(sent.length, 1, 'nothing new went out');
    assert.equal(cancelled.length, 0, 'the working order was left alone');
    // the SELL side is a different trade
    await o.placeOrder('scalp', decision({ order_type: 'SELL_STOP', entry: 1.099, sl: 1.1, tp1: 1.0975 }), null, EUR, 1);
    assert.equal(sent.length, 2);
    // intraday #2 has its own count; scalp #1 (sweep) is not a breakout trade
    await o.placeOrder('intraday', decision({ playbook_ref: 'intraday #2' }), null, EUR, 1);
    await o.placeOrder('scalp', decision({ playbook_ref: 'scalp #1', order_type: 'BUY_LIMIT', entry: 1.0995 }), null, EUR, 1);
    await o.placeOrder('scalp', decision({ playbook_ref: 'scalp #1', order_type: 'BUY_LIMIT', entry: 1.0995 }), null, EUR, 1);
    assert.equal(sent.length, 5);
});

test('a STOP sent at market is sized from the market price, not from the planned entry', async () => {
    // planned: entry 1.1010, stop 1.1000 = 10 pips. The market is 2 pips through: the fill is 12 pips from the stop.
    const through = bot({ tick: { bid: 1.1011, ask: 1.1012 } });
    through.o.overrides.set('GOLD_RISK_USD_PER_TRADE', '100');
    await through.o.placeOrder('scalp', decision(), null, EUR, 1);
    assert.equal(through.sent[0].orderType, 'MARKET');
    assert.equal(through.sent[0].volume, 0.42, 'half of $100 over 12 pips at $10 a pip per lot');
    // not through: a resting STOP keeps the planned 10 pips
    const resting = bot({ tick: { bid: 1.1, ask: 1.1002 } });
    resting.o.overrides.set('GOLD_RISK_USD_PER_TRADE', '100');
    await resting.o.placeOrder('scalp', decision(), null, EUR, 1);
    assert.equal(resting.sent[0].orderType, 'STOP');
    assert.equal(resting.sent[0].volume, 0.5);
});

test('"not chasing" leaves the order that is already working alone', async () => {
    const own = { orderId: 77, limitPrice: 0, stopPrice: 1.095, clientOrderId: 'gold-scalp-old', tradeData: { symbolId: 1, tradeSide: 1 } };
    const { o, sent, cancelled } = bot({ tick: { bid: 1.1013, ask: 1.1014 }, orders: [own] });
    await assert.rejects(o.placeOrder('scalp', decision(), null, EUR, 1), (e) => e instanceof OrderSkipped && /not chasing/.test(e.message));
    assert.equal(sent.length, 0);
    assert.deepEqual(cancelled, [], 'cancelling first left nothing working at all');
});

test('a refused order gives its scalp slot back and is reported; the day\'s first break stays used', async () => {
    const { o, sent } = bot({ tick: { bid: 1.1, ask: 1.1002 } });
    const said = [];
    o.activity = { push: (level, message, mode) => said.push({ level, message, mode }) };
    const uuid = await o.placeOrder('scalp', decision(), null, EUR, 1);
    assert.equal(o.scalpsToday(EUR), 1);
    o.onOrderError({ clientMsgId: uuid, errorCode: 'NOT_ENOUGH_MONEY', description: 'Not enough funds' });
    assert.equal(o.scalpsToday(EUR), 0);
    assert.equal(said.length, 1);
    assert.equal(said[0].level, 'error');
    assert.match(said[0].message, /refused by the broker: NOT_ENOUGH_MONEY: Not enough funds/);
    assert.equal(said[0].mode, 'EURUSD/scalp');
    // the same refusal twice, or the refusal of somebody else's request, changes nothing
    o.onOrderError({ clientMsgId: uuid, errorCode: 'NOT_ENOUGH_MONEY' });
    o.onOrderError({ clientMsgId: 'not-ours', errorCode: 'X' });
    o.onBrokerExecution({ clientMsgId: 'not-ours', executionType: 7 });
    assert.equal(said.length, 1);
    await assert.rejects(o.placeOrder('scalp', decision(), null, EUR, 1), (e) => e instanceof OrderSkipped && /already placed on the BUY side today/.test(e.message));
    assert.equal(sent.length, 1);
    // a rejection after acceptance arrives as an execution event of type 7
    const second = await o.placeOrder('scalp', decision({ order_type: 'SELL_STOP', entry: 1.099, sl: 1.1, tp1: 1.0975 }), null, EUR, 1);
    assert.equal(o.scalpsToday(EUR), 1);
    o.onBrokerExecution({ clientMsgId: second, executionType: 3 }); // a fill is not a refusal
    assert.equal(o.scalpsToday(EUR), 1);
    o.onBrokerExecution({ clientMsgId: second, executionType: 7, errorCode: 'MARKET_CLOSED' });
    assert.equal(o.scalpsToday(EUR), 0);
    assert.match(said[1].message, /MARKET_CLOSED/);
});

test('a LIMIT entry is untouched by the market check', async () => {
    const { o, sent } = bot({ tick: { bid: 1.1, ask: 1.1002 } });
    await o.placeOrder('swing', decision({ playbook_ref: 'swing #1', order_type: 'BUY_LIMIT', entry: 1.0995 }), null, EUR, 1);
    assert.equal(sent[0].orderType, 'LIMIT');
    assert.equal(sent[0].price, 1.0995);
});

// ---- first break only (runMode → firstBreakOnly) ----
const ta = (over = {}) => decision({ playbook_ref: 'intraday #2', ...over });

test('only the first range break per side per day is a trade; later signals become NO_TRADE', () => {
    const { o } = bot();
    o.breakoutSignalled = new Map();
    const first = o.firstBreakOnly(ta(), 'intraday', EUR, true);
    assert.equal(first.order_type, 'BUY_STOP', 'the first signal goes through');
    const later = o.firstBreakOnly(ta({ entry: 1.102 }), 'intraday', EUR, true);
    assert.equal(later.order_type, 'NO_TRADE');
    assert.match(later.reason, /BUY break was already signalled today at \d\d:\d\d UTC — only the first break per side per day/);
    assert.equal(later.near_miss, false, 'not handed to the AI lead as a near miss');
    // the other side, the other mode and non-break playbooks are independent
    assert.equal(o.firstBreakOnly(ta({ order_type: 'SELL_STOP', entry: 1.099, sl: 1.1, tp1: 1.0975 }), 'intraday', EUR, true).order_type, 'SELL_STOP');
    assert.equal(o.firstBreakOnly(ta({ playbook_ref: 'scalp #2' }), 'scalp', EUR, true).order_type, 'BUY_STOP');
    assert.equal(o.firstBreakOnly(ta({ playbook_ref: 'scalp #1', order_type: 'BUY_LIMIT' }), 'scalp', EUR, true).order_type, 'BUY_LIMIT');
    assert.equal(o.firstBreakOnly(ta({ playbook_ref: 'scalp #1', order_type: 'BUY_LIMIT' }), 'scalp', EUR, true).order_type, 'BUY_LIMIT');
    // swing #2 / position #2 are pullbacks: never limited by the range-break rule
    assert.equal(o.firstBreakOnly(ta({ playbook_ref: 'swing #2', order_type: 'BUY_LIMIT' }), 'swing', EUR, true).order_type, 'BUY_LIMIT');
    assert.equal(o.firstBreakOnly(ta({ playbook_ref: 'swing #2', order_type: 'BUY_LIMIT' }), 'swing', EUR, true).order_type, 'BUY_LIMIT');
});

test('manual analysis and demo rounds do not use up the day\'s first break', () => {
    const { o } = bot();
    o.breakoutSignalled = new Map();
    assert.equal(o.firstBreakOnly(ta(), 'intraday', EUR, false).order_type, 'BUY_STOP');
    assert.equal(o.firstBreakOnly(ta(), 'intraday', EUR, false).order_type, 'BUY_STOP');
    assert.equal(o.firstBreakOnly(ta(), 'intraday', EUR, true).order_type, 'BUY_STOP', 'the loop still gets its first break');
});

test('a break already placed today (e.g. a confirmed manual analysis) also blocks later signals', () => {
    const { o } = bot();
    o.breakoutSignalled = new Map();
    o.breakoutDone.set(`${EUR.key}:intraday:BUY`, new Date().toISOString().slice(0, 10));
    const d = o.firstBreakOnly(ta(), 'intraday', EUR, true);
    assert.equal(d.order_type, 'NO_TRADE');
    assert.match(d.reason, /already signalled today — only the first break/);
});

// ---- intraday sessions: the first break belongs to the session's range ----
const at = (iso, fn) => {
    const RealDate = Date;
    const fixed = new RealDate(iso).getTime();
    // eslint-disable-next-line no-global-assign
    Date = class extends RealDate {
        constructor(...a) {
            super(...(a.length ? a : [fixed]));
        }
        static now() {
            return fixed;
        }
    };
    try {
        return fn();
    } finally {
        // eslint-disable-next-line no-global-assign
        Date = RealDate;
    }
};

test('each session has its own first break: London open by UTC day, New York open by its range', () => {
    const { o } = bot();
    o.breakoutSignalled = new Map();
    o.runtimeSessions = ['london', 'new-york-open'];
    // Wednesday 11 Nov 2026, 03:30 New York: London open
    at('2026-11-11T08:30:00Z', () => {
        assert.equal(o.firstBreakOnly(ta(), 'intraday', EUR, true).order_type, 'BUY_STOP');
        const later = o.firstBreakOnly(ta(), 'intraday', EUR, true);
        assert.match(later.reason, /already signalled today at 08:30 UTC — only the first break per side per day/);
    });
    // 09:30 New York the same day: New York open breaks another range, so its first BUY is a trade
    at('2026-11-11T14:30:00Z', () => {
        const first = o.firstBreakOnly(ta(), 'intraday', EUR, true);
        assert.equal(first.order_type, 'BUY_STOP', first.reason);
        const later = o.firstBreakOnly(ta(), 'intraday', EUR, true);
        assert.equal(later.order_type, 'NO_TRADE');
        assert.match(
            later.reason,
            /the BUY break of the 03:00–09:00 New York range was already signalled in this session \(New York open\) at 14:30 UTC — only the first break per side per session/,
        );
        assert.deepEqual(o.breakoutSignalled.get('EURUSD:intraday:BUY:new-york-open'), { day: 'new-york-open@2026-11-11T14:00Z', at: '14:30' });
    });
    // the next day's New York open is a new range
    at('2026-11-12T14:30:00Z', () => {
        assert.equal(o.firstBreakOnly(ta(), 'intraday', EUR, true).order_type, 'BUY_STOP');
    });
});

test('one breakout trade per side per session: a second order in the same session is skipped, the next session is not', async () => {
    const { o, sent } = bot({ tick: { bid: 1.1, ask: 1.1002 } });
    o.runtimeSessions = ['london', 'new-york-open'];
    const RealDate = Date;
    const run = async (iso, fn) => {
        const fixed = new RealDate(iso).getTime();
        // eslint-disable-next-line no-global-assign
        Date = class extends RealDate {
            constructor(...a) {
                super(...(a.length ? a : [fixed]));
            }
            static now() {
                return fixed;
            }
        };
        try {
            o.ticks.set(EUR.key, { bid: 1.1, ask: 1.1002, at: fixed });
            return await fn();
        } finally {
            // eslint-disable-next-line no-global-assign
            Date = RealDate;
        }
    };
    const order = () => ta({ valid_until_utc: new Date(Date.now() + 3_600_000).toISOString() });
    await run('2026-11-11T08:30:00Z', async () => {
        await o.placeOrder('intraday', order(), null, EUR, 1);
        await assert.rejects(() => o.placeOrder('intraday', order(), null, EUR, 1), /already placed on the BUY side today — one breakout trade per side per day/);
    });
    await run('2026-11-11T14:30:00Z', async () => {
        await o.placeOrder('intraday', order(), null, EUR, 1);
        await assert.rejects(
            () => o.placeOrder('intraday', order(), null, EUR, 1),
            (e) => e instanceof OrderSkipped && /in this session \(New York open\) — one breakout trade per side per session/.test(e.message),
        );
    });
    assert.equal(sent.length, 2, 'one order in each session');
});

