/**
 * Two choices made at the moment an order goes out (placeOrder):
 *
 *  - GOLD_EXIT_<MODE> = "<target>:<stop>": the order carries a target and a stop that are multiples
 *    of the rule's own stop distance. A nearer target makes most trades close in profit; it does
 *    not make the mode earn more (docs/strategy-research.md, addenda F and G). The lot size follows
 *    the stop really sent, so the money at risk stays the same.
 *  - GOLD_SWAP_MAX_COST_R: a swing or position trade whose side pays more swap over a typical hold
 *    than this share of the stop is not taken.
 *
 * Uses dist/ (no broker, no network): npm run build:api && node --test test/exit-and-swap.test.js
 */
const { test } = require('node:test');
const assert = require('node:assert/strict');
const path = require('path');

const DIST = path.join(__dirname, '..', 'dist');
const { GoldAutomateService } = require(path.join(DIST, 'gold/gold-automate.service'));
const { INSTRUMENTS } = require(path.join(DIST, 'gold/domain/instruments'));
const { OrderSkipped } = require(path.join(DIST, 'gold/domain/domain-error'));
const { parseExitShape, shapedLevels } = require(path.join(DIST, 'gold/domain/exit-shape'));

const EUR = INSTRUMENTS.EURUSD;
const JPY = INSTRUMENTS.USDJPY;
const near = (a, b) => Math.abs(a - b) < 1e-9;

function bot({ tick, settings = {}, swap = null } = {}) {
    const o = Object.create(GoldAutomateService.prototype);
    o.logger = { log() {}, warn() {}, error() {}, debug() {} };
    o.overrides = new Map(Object.entries({ GOLD_RISK_USD_PER_TRADE: '100', ...settings }));
    o.configService = { get: (k, d) => d };
    o.ticks = new Map();
    if (tick) o.ticks.set(EUR.key, { ...tick, at: Date.now() });
    o.scalpCount = new Map();
    o.breakoutDone = new Map();
    o.sentOrders = new Map();
    o.setups = new Map();
    o.placeChain = Promise.resolve();
    o.instruments = { active: EUR, swapOf: () => swap };
    o.activity = { push() {} };
    o.engine = () => 'ta';
    const sent = [];
    const created = [];
    o.ctraderService = { getPositions: async () => ({ position: [], order: [] }), cancelOrder: async () => {} };
    o.ordersService = { createOrder: async (doc) => created.push(doc) };
    o.executionService = { executeOrder: async (params) => sent.push(params) };
    return { o, sent, created };
}

const decision = (over = {}) => ({
    order_type: 'BUY_LIMIT',
    entry: 1.101,
    sl: 1.1,
    tp1: 1.1035,
    tp2: 1.105,
    rr_tp1: 2.5,
    confidence: 8,
    size: 'half',
    valid_until_utc: new Date(Date.now() + 3_600_000).toISOString(),
    invalidation: '',
    playbook_ref: 'swing #2',
    reason: 'pullback',
    analysis_summary: '',
    ...over,
});

test('the setting: "<target>:<stop>", anything else keeps the rule\'s own levels', () => {
    assert.deepEqual(parseExitShape('0.5:2'), { targetR: 0.5, stopMult: 2 });
    assert.deepEqual(parseExitShape(' 0.33:1.5 '), { targetR: 0.33, stopMult: 1.5 });
    for (const bad of ['', 'standard', 'near', '0.5', '0:2', '0.5:9', '9:1', '-1:2', undefined, null]) {
        assert.equal(parseExitShape(bad), null, String(bad));
    }
});

test('levels are multiples of the rule\'s stop distance, mirrored for a sell', () => {
    const buy = shapedLevels(1.101, 1.1, { targetR: 0.5, stopMult: 2 });
    assert.ok(near(buy.sl, 1.099) && near(buy.tp, 1.1015));
    const sell = shapedLevels(1.099, 1.1, { targetR: 0.5, stopMult: 2 });
    assert.ok(near(sell.sl, 1.101) && near(sell.tp, 1.0985));
});

test('with an exit shape the order carries its own stop and target, and the lots follow that stop', async () => {
    const { o, sent, created } = bot({ settings: { GOLD_EXIT_SWING: '0.5:2' } });
    const d = decision();
    await o.placeOrder('swing', d, null, EUR, 1);
    // rule: entry 1.1010, stop 10 pips. Sent: stop 20 pips, target 5 pips.
    assert.ok(near(sent[0].stopLoss, 1.099));
    assert.ok(near(sent[0].takeProfit, 1.1015));
    assert.equal(sent[0].price, 1.101);
    assert.equal(sent[0].volume, 0.25, 'half of $100 over 20 pips: the money at risk is unchanged');
    assert.ok(near(created[0].stopLoss, 1.099) && near(created[0].takeProfit, 1.1015), 'the record shows what was sent');
    // the decision itself now shows the levels that went out
    assert.ok(near(d.sl, 1.099) && near(d.tp1, 1.1015));
    assert.equal(d.tp2, null);
    assert.equal(d.rr_tp1, 0.25);
    assert.match(d.reason, /exit: target 0\.5x, stop 2x/);
});

test('without the setting, and for the other modes, nothing changes', async () => {
    const plain = bot();
    await plain.o.placeOrder('swing', decision(), null, EUR, 1);
    assert.equal(plain.sent[0].stopLoss, 1.1);
    assert.equal(plain.sent[0].takeProfit, 1.1035);
    assert.equal(plain.sent[0].volume, 0.5);
    const other = bot({ settings: { GOLD_EXIT_SWING: '0.5:2' } });
    await other.o.placeOrder('intraday', decision({ playbook_ref: 'intraday #1' }), null, EUR, 1);
    assert.equal(other.sent[0].stopLoss, 1.1);
    assert.equal(other.sent[0].takeProfit, 1.1035);
    const bad = bot({ settings: { GOLD_EXIT_SWING: 'near' } });
    await bad.o.placeOrder('swing', decision(), null, EUR, 1);
    assert.equal(bad.sent[0].stopLoss, 1.1, 'an unreadable setting falls back to the rule');
});

test('a STOP sent at market is shaped from the market price', async () => {
    // market 2 pips through the level: the rule's stop is 12 pips from the fill
    const { o, sent } = bot({ tick: { bid: 1.1011, ask: 1.1012 }, settings: { GOLD_EXIT_SCALP: '0.5:1' } });
    await o.placeOrder('scalp', decision({ order_type: 'BUY_STOP', playbook_ref: 'scalp #2', tp1: 1.1025 }), null, EUR, 1);
    assert.equal(sent[0].orderType, 'MARKET');
    assert.ok(near(sent[0].stopLoss, 1.1));
    assert.ok(near(sent[0].takeProfit, 1.1018));
});

// ---- swap ----
const jpySell = () =>
    decision({ order_type: 'SELL_LIMIT', entry: 159.0, sl: 159.83, tp1: 157.3, tp2: null, playbook_ref: 'swing #2' });
const RATES = { long: 0.84, short: -1.7, unit: 'pips', tripleDay: 3 };

test('a swing trade on the side that pays heavy swap is not taken', async () => {
    const { o, sent } = bot({ swap: RATES });
    await assert.rejects(
        o.placeOrder('swing', jpySell(), null, JPY, 4),
        (e) => e instanceof OrderSkipped && /SELL on USDJPY costs about 11\.9 pips of swap over a typical 7-night hold \(0\.14R of the stop, limit 0\.1R\)/.test(e.message),
    );
    assert.equal(sent.length, 0);
});

test('the side that earns swap, a small cost, other modes and an unknown rate all go through', async () => {
    const earns = bot({ swap: RATES });
    await earns.o.placeOrder('swing', decision({ entry: 159.0, sl: 158.17, tp1: 160.7 }), null, JPY, 4);
    assert.equal(earns.sent.length, 1);
    // GBPUSD-like: -0.4 pip a night, 7 nights = 2.8 pips on a 10-pip stop would be 0.28R; on 110 pips it is 0.03R
    const small = bot({ swap: { long: -0.39, short: -0.42, unit: 'pips', tripleDay: 3 } });
    await small.o.placeOrder('swing', decision({ entry: 1.31, sl: 1.299, tp1: 1.335 }), null, INSTRUMENTS.GBPUSD, 2);
    assert.equal(small.sent.length, 1);
    const intraday = bot({ swap: RATES });
    await intraday.o.placeOrder('intraday', { ...jpySell(), playbook_ref: 'intraday #1' }, null, JPY, 4);
    assert.equal(intraday.sent.length, 1, 'an intraday trade is not held through seven nights');
    const unknown = bot({ swap: null });
    await unknown.o.placeOrder('swing', jpySell(), null, JPY, 4);
    assert.equal(unknown.sent.length, 1);
});

test('GOLD_SWAP_MAX_COST_R: a higher limit lets it through, 0 switches the check off', async () => {
    const loose = bot({ swap: RATES, settings: { GOLD_SWAP_MAX_COST_R: '0.2' } });
    await loose.o.placeOrder('swing', jpySell(), null, JPY, 4);
    assert.equal(loose.sent.length, 1);
    const off = bot({ swap: RATES, settings: { GOLD_SWAP_MAX_COST_R: '0' } });
    await off.o.placeOrder('swing', jpySell(), null, JPY, 4);
    assert.equal(off.sent.length, 1);
});

test('the swap is judged on the rule\'s stop, before the exit shape widens it', async () => {
    const { o, sent } = bot({ swap: RATES, settings: { GOLD_EXIT_SWING: '0.5:2' } });
    await assert.rejects(o.placeOrder('swing', jpySell(), null, JPY, 4), OrderSkipped);
    assert.equal(sent.length, 0);
});
