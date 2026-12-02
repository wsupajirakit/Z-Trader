/**
 * A setup that has waited its time without filling is dropped.
 *
 * 1-2 Dec 2026: the swing rule proposed the same SELL LIMIT at the same level every hour for 23
 * hours; the order waited about 100 pips from the market all that time. The thesis behind a
 * pullback order is the market of the hour it was found in. GOLD_MAX_WAIT_MIN_<MODE> caps how long
 * a setup may wait, counted from the first round of the unbroken run that proposed it; the default
 * for swing is 12 hours, by which nine in ten of the replayed swing fills had happened
 * (docs/strategy-research.md, addendum J).
 *
 * Uses dist/ (no broker, no network): npm run build:api && node --test test/wait-cap.test.js
 */
const { test } = require('node:test');
const assert = require('node:assert/strict');
const path = require('path');

const DIST = path.join(__dirname, '..', 'dist');
const { GoldAutomateService } = require(path.join(DIST, 'gold/gold-automate.service'));
const { INSTRUMENTS } = require(path.join(DIST, 'gold/domain/instruments'));

const EUR = INSTRUMENTS.EURUSD;
const EUR_ID = 1;
const HOUR = 3_600_000;
const T0 = Date.parse('2026-12-01T10:00:20Z');

const SELL = (entry = 1.09691) => ({
    order_type: 'SELL_LIMIT', entry, sl: entry + 0.0099, tp1: entry - 0.0215, tp2: null, rr_tp1: 2.2, confidence: 8,
    size: 'half', playbook_ref: 'swing #2', invalidation: '', valid_until_utc: null, reason: 'pullback', analysis_summary: '',
});
const BUY = (entry = 1.08) => ({ ...SELL(entry), order_type: 'BUY_LIMIT', sl: entry - 0.0099, tp1: entry + 0.0215 });
const NO_TRADE = { order_type: 'NO_TRADE', entry: null, reason: 'No swing setup this round' };
const order = (orderId, clientOrderId, side = 2) => ({ orderId, limitPrice: 1.09691, clientOrderId, tradeData: { symbolId: EUR_ID, tradeSide: side } });

function bot({ orders = [], settings = {}, readFails = false } = {}) {
    const o = Object.create(GoldAutomateService.prototype);
    const calls = { cancelled: [], marked: [], said: [] };
    o.logger = { log() {}, warn() {}, error() {}, debug() {} };
    o.overrides = new Map(Object.entries(settings));
    o.configService = { get: (k, d) => d };
    o.setups = new Map();
    o.activity = { push: (level, message, mode) => calls.said.push({ level, message, mode }) };
    o.ctraderService = {
        getPositions: async () => {
            if (readFails) throw new Error('timeout');
            return { position: [], order: orders };
        },
        cancelOrder: async (id) => calls.cancelled.push(id),
    };
    o.ordersService = { updateOrderStatus: async (uuid, status, details) => calls.marked.push({ uuid, status, details }) };
    // run one "round" at a given time
    o.at = async (ts, mode, rule) => {
        const real = Date.now;
        Date.now = () => ts;
        try {
            return await o.dropIfWaitedTooLong(mode, EUR, EUR_ID, rule);
        } finally {
            Date.now = real;
        }
    };
    return { o, calls };
}

test('the age of a setup runs from the first round of an unbroken run at the same level', async () => {
    const { o } = bot();
    await o.at(T0, 'swing', SELL());
    await o.at(T0 + HOUR, 'swing', SELL());
    assert.equal(o.setups.get('EURUSD:swing').since, T0);
    // within the duplicate guard's 3 pips it is still the same setup
    await o.at(T0 + 2 * HOUR, 'swing', SELL(1.09711));
    assert.equal(o.setups.get('EURUSD:swing').since, T0);
    // another level, or the other side, is a new setup
    await o.at(T0 + 3 * HOUR, 'swing', SELL(1.0985));
    assert.equal(o.setups.get('EURUSD:swing').since, T0 + 3 * HOUR);
    await o.at(T0 + 4 * HOUR, 'swing', BUY());
    assert.equal(o.setups.get('EURUSD:swing').since, T0 + 4 * HOUR);
    // a round without a proposal ends the run; a rule that could not look does not
    await o.at(T0 + 5 * HOUR, 'swing', { order_type: 'NO_TRADE', entry: null, reason: 'TA error: x' });
    assert.equal(o.setups.get('EURUSD:swing').since, T0 + 4 * HOUR);
    await o.at(T0 + 6 * HOUR, 'swing', NO_TRADE);
    assert.equal(o.setups.has('EURUSD:swing'), false);
    // each instrument and mode has its own
    await o.at(T0 + 7 * HOUR, 'position', SELL());
    assert.equal(o.setups.get('EURUSD:position').since, T0 + 7 * HOUR);
});

test('a swing setup that has waited twelve hours is dropped: its order is cancelled and it is not sent again', async () => {
    const { o, calls } = bot({ orders: [order(11, 'gold-swing-aaa'), order(12, 'gold-position-bbb'), order(13, 'gold-swing-buy', 1)] });
    const first = await o.at(T0, 'swing', SELL());
    assert.equal(first.order_type, 'SELL_LIMIT', 'a new setup goes through untouched');
    assert.equal((await o.at(T0 + 11 * HOUR + 59 * 60_000, 'swing', SELL())).order_type, 'SELL_LIMIT');
    assert.deepEqual(calls.cancelled, []);

    const dropped = await o.at(T0 + 12 * HOUR, 'swing', SELL());
    assert.equal(dropped.order_type, 'NO_TRADE');
    assert.equal(dropped.entry, null);
    assert.equal(dropped.near_miss, false, 'not handed to the AI as a near miss');
    assert.match(dropped.reason, /swing #2: the SELL setup at 1\.09691 is dropped — it has waited 12 h without filling \(limit 12 h\)/);
    assert.deepEqual(calls.cancelled, [11], 'this mode, this side, nothing else');
    assert.equal(calls.marked[0].status, 'CANCELLED');
    assert.match(calls.marked[0].details.cancelReason, /waited 12 h without filling/);

    // an hour later the rule still proposes it: still dropped
    assert.equal((await o.at(T0 + 13 * HOUR, 'swing', SELL())).order_type, 'NO_TRADE');
    // the rule moves to another level: that is a new setup and it trades
    assert.equal((await o.at(T0 + 14 * HOUR, 'swing', SELL(1.0935))).order_type, 'SELL_LIMIT');
});

test('the cap is a setting per mode: off by default for the others, changeable for swing', async () => {
    for (const mode of ['scalp', 'intraday', 'position']) {
        const { o } = bot();
        await o.at(T0, mode, SELL());
        assert.equal((await o.at(T0 + 72 * HOUR, mode, SELL())).order_type, 'SELL_LIMIT', mode);
    }
    const off = bot({ settings: { GOLD_MAX_WAIT_MIN_SWING: '0' } });
    await off.o.at(T0, 'swing', SELL());
    assert.equal((await off.o.at(T0 + 72 * HOUR, 'swing', SELL())).order_type, 'SELL_LIMIT');
    const short = bot({ settings: { GOLD_MAX_WAIT_MIN_SWING: '90' } });
    await short.o.at(T0, 'swing', SELL());
    assert.equal((await short.o.at(T0 + HOUR, 'swing', SELL())).order_type, 'SELL_LIMIT');
    const d = await short.o.at(T0 + 2 * HOUR, 'swing', SELL());
    assert.equal(d.order_type, 'NO_TRADE');
    assert.match(d.reason, /waited 2 h without filling \(limit 1\.5 h\)/);
    // an empty key (a copied .env.example) is the default, not "no cap"
    const empty = bot({ settings: { GOLD_MAX_WAIT_MIN_SWING: '' } });
    await empty.o.at(T0, 'swing', SELL());
    assert.equal((await empty.o.at(T0 + 12 * HOUR, 'swing', SELL())).order_type, 'NO_TRADE');
    const intraday = bot({ settings: { GOLD_MAX_WAIT_MIN_INTRADAY: '30' } });
    await intraday.o.at(T0, 'intraday', SELL());
    assert.equal((await intraday.o.at(T0 + HOUR, 'intraday', SELL())).order_type, 'NO_TRADE');
});

test('a broker that cannot be read does not keep a waited-out setup alive', async () => {
    const { o, calls } = bot({ orders: [order(11, 'gold-swing-aaa')], readFails: true });
    await o.at(T0, 'swing', SELL());
    assert.equal((await o.at(T0 + 12 * HOUR, 'swing', SELL())).order_type, 'NO_TRADE');
    assert.deepEqual(calls.cancelled, []);
});

test('the rules added in December are on without any setting, and a blank setting does not switch them off', () => {
    for (const blank of [undefined, '', '   ']) {
        const settings = {};
        if (blank !== undefined) {
            for (const k of ['GOLD_MAX_WAIT_MIN_SWING', 'GOLD_SCALP_FLAT_ET', 'GOLD_SWAP_MAX_COST_R', 'GOLD_CANCEL_STALE', 'GOLD_CANCEL_ON_STOP']) settings[k] = blank;
        }
        const { o } = bot({ settings });
        assert.equal(o.maxWaitMin('swing'), 720, `wait cap, setting ${JSON.stringify(blank)}`);
        assert.equal(o.maxWaitMin('intraday'), 0);
        assert.equal(o.scalpFlatMinute(), 16 * 60 + 50);
        assert.equal(o.swapMaxCostR(), 0.1);
        assert.deepEqual(o.cancelStaleModes(), ['swing', 'position']);
        assert.equal(o.cfgOr('GOLD_CANCEL_ON_STOP', 'true'), 'true');
    }
    // switching one off takes saying so
    const off = bot({ settings: { GOLD_MAX_WAIT_MIN_SWING: '0', GOLD_SCALP_FLAT_ET: 'off', GOLD_SWAP_MAX_COST_R: '0', GOLD_CANCEL_STALE: 'off', GOLD_CANCEL_ON_STOP: 'false' } }).o;
    assert.equal(off.maxWaitMin('swing'), 0);
    assert.equal(off.scalpFlatMinute(), null);
    assert.equal(off.swapMaxCostR(), 0);
    assert.deepEqual(off.cancelStaleModes(), []);
    assert.equal(off.cfgOr('GOLD_CANCEL_ON_STOP', 'true'), 'false');
});

// ---- the order's own expiry at the broker ----
function placer(settings = {}) {
    const o = Object.create(GoldAutomateService.prototype);
    o.logger = { log() {}, warn() {}, error() {}, debug() {} };
    o.overrides = new Map(Object.entries({ GOLD_RISK_USD_PER_TRADE: '100', ...settings }));
    o.configService = { get: (k, d) => d };
    o.ticks = new Map();
    o.scalpCount = new Map();
    o.breakoutDone = new Map();
    o.sentOrders = new Map();
    o.setups = new Map();
    o.placeChain = Promise.resolve();
    o.instruments = { active: EUR, swapOf: () => null };
    o.activity = { push() {} };
    o.engine = () => 'ta';
    const sent = [];
    o.ctraderService = { getPositions: async () => ({ position: [], order: [] }), cancelOrder: async () => {} };
    o.ordersService = { createOrder: async () => null };
    o.executionService = { executeOrder: async (params) => sent.push(params) };
    return { o, sent };
}

test('the order expires at the broker when its setup has waited its time, or at the rule\'s validity if that is sooner', async () => {
    const now = Date.now();
    // the setup was first proposed five hours ago; the rule gives the order 24 hours
    const five = placer();
    five.o.setups.set('EURUSD:swing', { side: 'SELL', entry: 1.09691, since: now - 5 * HOUR });
    const d = { ...SELL(), valid_until_utc: new Date(now + 24 * HOUR).toISOString() };
    await five.o.placeOrder('swing', d, null, EUR, EUR_ID);
    assert.equal(five.sent[0].expirationTimestamp, now + 7 * HOUR, 'twelve hours from the first proposal');
    assert.equal(Date.parse(d.valid_until_utc), now + 7 * HOUR, 'the record shows the same expiry');
    // the rule's own validity is sooner: it stays
    const soon = placer();
    soon.o.setups.set('EURUSD:swing', { side: 'SELL', entry: 1.09691, since: now });
    await soon.o.placeOrder('swing', { ...SELL(), valid_until_utc: new Date(now + 2 * HOUR).toISOString() }, null, EUR, EUR_ID);
    assert.equal(soon.sent[0].expirationTimestamp, now + 2 * HOUR);
    // no cap for the mode: the rule's validity, as before
    const none = placer();
    await none.o.placeOrder('intraday', { ...SELL(), playbook_ref: 'intraday #1', valid_until_utc: new Date(now + 2 * HOUR).toISOString() }, null, EUR, EUR_ID);
    assert.equal(none.sent[0].expirationTimestamp, now + 2 * HOUR);
});
