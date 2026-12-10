/**
 * The bot never stacks the same setup and never sends an order blind (3 Nov 2026 incident: the
 * scalp round re-sent GBPUSD BUY LIMIT @1.34176 five times, scalp + intraday both sent EURUSD
 * @1.1197, and all of them filled in the same second).
 *
 * Uses dist/ (no broker, no network, no Mongo). Run: npm run build:api && node --test test/working-orders.test.js
 */
const { test } = require('node:test');
const assert = require('node:assert/strict');
const path = require('path');
const Long = require('long');

const DIST = path.join(__dirname, '..', 'dist');
const { GoldAutomateService } = require(path.join(DIST, 'gold/gold-automate.service'));
const { OrderSkipped, DomainError } = require(path.join(DIST, 'gold/domain/domain-error'));
const { workingEntries, duplicateOf, pendingPrice, exposuresNow } = require(path.join(DIST, 'gold/domain/working-orders'));
const { INSTRUMENTS } = require(path.join(DIST, 'gold/domain/instruments'));

const GBP = INSTRUMENTS.GBPUSD;
const GBP_ID = 2;
const BUY_LIMIT = (entry) => ({
    order_type: 'BUY_LIMIT', entry, sl: entry - 0.0006, tp1: entry + 0.0015, tp2: null, rr_tp1: 2.5,
    confidence: 7, size: 'half', playbook_ref: 'scalp #1', invalidation: '', valid_until_utc: null,
    reason: 'r', analysis_summary: 's',
});
// shaped like a decoded ProtoOAReconcileRes: int64 fields arrive as Long objects
const pending = (orderId, price, clientOrderId, side = 1) => ({
    orderId: Long.fromNumber(orderId),
    limitPrice: price,
    clientOrderId,
    tradeData: { symbolId: Long.fromNumber(GBP_ID), tradeSide: side, volume: Long.fromNumber(20_000_000) },
});

// a resting STOP order as protobufjs decodes it: the unset limit price reads 0, not undefined
const pendingStop = (orderId, price, clientOrderId, side = 1) => ({
    ...pending(orderId, 0, clientOrderId, side),
    stopPrice: price,
});

function bot(reconcile, { cancelFails = false, settings = {} } = {}) {
    const o = Object.create(GoldAutomateService.prototype);
    const calls = { sent: [], cancelled: [] };
    o.logger = { log() {}, warn() {}, error() {}, debug() {} };
    o.overrides = new Map(Object.entries(settings));
    o.sentOrders = new Map();
    o.setups = new Map();
    o.placeChain = Promise.resolve();
    o.instruments = { profileBySymbolId: (id) => (id === GBP_ID ? GBP : null), swapOf: () => null };
    o.ctraderService = {
        getPositions: async () => {
            if (reconcile instanceof Error) throw reconcile;
            return reconcile;
        },
        cancelOrder: async (id) => {
            if (cancelFails) throw new Error('TRADING_DISABLED');
            calls.cancelled.push(id);
        },
    };
    o.sizeOrder = () => ({ lots: 2 });
    o.scalpsToday = () => 0;
    o.scalpCount = new Map();
    o.ordersService = { createOrder: async () => null };
    o.engine = () => 'ta';
    o.tickSnapshot = () => null;
    o.activity = { push() {} };
    o.executionService = { executeOrder: async (params) => calls.sent.push(params) };
    return { o, calls };
}

test('the same setup already pending is not sent again, even without our clientOrderId', async () => {
    const { o, calls } = bot({ position: [], order: [pending(1, 1.34176, '')] });
    await assert.rejects(o.placeOrder('scalp', BUY_LIMIT(1.34176), null, GBP, GBP_ID), OrderSkipped);
    assert.equal(calls.sent.length, 0);
});

test('another mode holding the same price is the same setup (scalp vs intraday)', async () => {
    const { o, calls } = bot({ position: [], order: [pending(9, 1.11970, 'gold-intraday-abc')] });
    await assert.rejects(o.placeOrder('scalp', BUY_LIMIT(1.1197), null, GBP, GBP_ID), OrderSkipped);
    assert.equal(calls.sent.length, 0);
});

test('an open position at that price also blocks a repeat', async () => {
    const pos = { positionId: Long.fromNumber(5), price: 1.34176, tradeData: { symbolId: Long.fromNumber(GBP_ID), tradeSide: 1 } };
    const { o, calls } = bot({ position: [pos], order: [] });
    await assert.rejects(o.placeOrder('scalp', BUY_LIMIT(1.3418), null, GBP, GBP_ID), OrderSkipped);
    assert.equal(calls.sent.length, 0);
});

test('a new round replaces its own previous order (cancel, then send)', async () => {
    const { o, calls } = bot({ position: [], order: [pending(7, 1.34176, 'gold-scalp-old')] });
    await o.placeOrder('scalp', BUY_LIMIT(1.34176), null, GBP, GBP_ID);
    assert.deepEqual(calls.cancelled, [7]);
    assert.equal(calls.sent.length, 1);
});

test('fail closed: broker unreadable or cancel refused = no new order', async () => {
    const down = bot(new Error('timeout'));
    await assert.rejects(down.o.placeOrder('scalp', BUY_LIMIT(1.34), null, GBP, GBP_ID), DomainError);
    assert.equal(down.calls.sent.length, 0);
    const stuck = bot({ position: [], order: [pending(7, 1.34176, 'gold-scalp-old')] }, { cancelFails: true });
    await assert.rejects(stuck.o.placeOrder('scalp', BUY_LIMIT(1.34176), null, GBP, GBP_ID), DomainError);
    assert.equal(stuck.calls.sent.length, 0);
});

test('a different setup still goes out', async () => {
    const { o, calls } = bot({ position: [], order: [pending(1, 1.34176, '', 1), pending(2, 1.3420, '', 2)] });
    await o.placeOrder('scalp', BUY_LIMIT(1.3405), null, GBP, GBP_ID); // 12.6 pips away, and the SELL is the other side
    assert.equal(calls.sent.length, 1);
});

test('a resting STOP order is seen at its stop price, not at 0', async () => {
    assert.equal(pendingPrice({ limitPrice: 0, stopPrice: 1.34176 }), 1.34176);
    assert.equal(pendingPrice({ limitPrice: 1.3, stopPrice: 0 }), 1.3);
    const rec = { position: [], order: [pendingStop(9, 1.34176, 'gold-intraday-abc')] };
    assert.equal(workingEntries(rec, GBP_ID)[0].price, 1.34176);
    const { o, calls } = bot(rec);
    await assert.rejects(o.placeOrder('scalp', BUY_LIMIT(1.3418), null, GBP, GBP_ID), (e) => e instanceof OrderSkipped && /already working/.test(e.message));
    assert.equal(calls.sent.length, 0);
    assert.match((await o.getOpenPositions(GBP, GBP_ID)).summary, /@ 1\.34176/);
});

test('a skipped round leaves the previous order of its mode working', async () => {
    // our own older scalp order far away, and another mode already holding the new level
    const rec = { position: [], order: [pending(7, 1.33, 'gold-scalp-old'), pending(9, 1.34176, 'gold-intraday-abc')] };
    const { o, calls } = bot(rec);
    await assert.rejects(o.placeOrder('scalp', BUY_LIMIT(1.34176), null, GBP, GBP_ID), OrderSkipped);
    assert.deepEqual(calls.cancelled, [], 'nothing was cancelled for an order that never went out');
    assert.equal(calls.sent.length, 0);
});

test('the exposure caps are read again when the order has its turn', async () => {
    // two exposures on the symbol appeared while the round was analysing; the limit is 2
    const rec = { position: [], order: [pending(1, 1.31, 'gold-swing-a'), pending(2, 1.32, 'gold-intraday-b')] };
    const full = bot(rec, { settings: { GOLD_MAX_OPEN_POSITIONS: '2' } });
    await assert.rejects(full.o.placeOrder('scalp', BUY_LIMIT(1.34176), null, GBP, GBP_ID), (e) => e instanceof OrderSkipped && /now has 2 open exposures/.test(e.message));
    assert.equal(full.calls.sent.length, 0);
    // 0 = no cap on the instrument: the same two exposures no longer stop the order
    const open = bot(rec, { settings: { GOLD_MAX_OPEN_POSITIONS: '0' } });
    await open.o.placeOrder('scalp', BUY_LIMIT(1.34176), null, GBP, GBP_ID);
    assert.equal(open.calls.sent.length, 1, 'no cap: the order goes out');
    // ... and the same setup is still not entered twice, cap or no cap
    const twice = bot({ position: [], order: [pending(9, 1.34176, 'gold-intraday-abc')] }, { settings: { GOLD_MAX_OPEN_POSITIONS: '0' } });
    await assert.rejects(twice.o.placeOrder('scalp', BUY_LIMIT(1.3418), null, GBP, GBP_ID), (e) => e instanceof OrderSkipped && /already working/.test(e.message));
    // the order it replaces does not count against it
    const own = bot({ position: [], order: [pending(1, 1.31, 'gold-swing-a'), pending(7, 1.33, 'gold-scalp-old')] }, { settings: { GOLD_MAX_OPEN_POSITIONS: '2' } });
    await own.o.placeOrder('scalp', BUY_LIMIT(1.34176), null, GBP, GBP_ID);
    assert.deepEqual(own.calls.cancelled, [7]);
    assert.equal(own.calls.sent.length, 1);
    // total over every instrument
    const total = bot(rec, { settings: { GOLD_MAX_OPEN_POSITIONS_TOTAL: '2' } });
    await assert.rejects(total.o.placeOrder('scalp', BUY_LIMIT(1.34176), null, GBP, GBP_ID), (e) => e instanceof OrderSkipped && /combined now have 2/.test(e.message));
});

test('an order sent a moment ago counts even while the broker does not list it yet', async () => {
    const { o, calls } = bot({ position: [], order: [] }, { settings: { GOLD_MAX_OPEN_POSITIONS: '1' } });
    await o.placeOrder('scalp', BUY_LIMIT(1.34176), null, GBP, GBP_ID);
    assert.equal(calls.sent.length, 1);
    assert.equal(o.sentOrders.size, 1);
    // the reconcile stub still shows nothing; a second order of another mode must not take the same slot
    await assert.rejects(o.placeOrder('intraday', BUY_LIMIT(1.36), null, GBP, GBP_ID), OrderSkipped);
    assert.equal(calls.sent.length, 1);
});

test('orders go out one at a time', async () => {
    const { o, calls } = bot({ position: [], order: [] });
    let inside = 0;
    let most = 0;
    o.ctraderService.getPositions = async () => {
        inside++;
        most = Math.max(most, inside);
        await new Promise((r) => setTimeout(r, 20));
        inside--;
        return { position: [], order: [] };
    };
    const a = o.placeOrder('scalp', BUY_LIMIT(1.34), null, GBP, GBP_ID);
    const b = o.placeOrder('intraday', BUY_LIMIT(1.36), null, GBP, GBP_ID);
    const c = o.placeOrder('swing', BUY_LIMIT(1.38), null, GBP, GBP_ID);
    await Promise.all([a, b, c]);
    assert.equal(most, 1);
    assert.equal(calls.sent.length, 3);
    // a failed order does not block the queue
    o.ctraderService.getPositions = async () => {
        throw new Error('timeout');
    };
    await assert.rejects(o.placeOrder('scalp', BUY_LIMIT(1.3), null, GBP, GBP_ID), DomainError);
    o.ctraderService.getPositions = async () => ({ position: [], order: [] });
    await o.placeOrder('position', BUY_LIMIT(1.2), null, GBP, GBP_ID);
    assert.equal(calls.sent.length, 4);
});

test('exposuresNow: reconcile, minus the replaced order, plus what is still in flight', () => {
    const known = (id) => id === GBP_ID || id === 5;
    const other = { ...pending(4, 1.1, 'gold-swing-x'), tradeData: { symbolId: Long.fromNumber(5), tradeSide: 1 } };
    const stranger = { ...pending(6, 9, 'zzz'), tradeData: { symbolId: Long.fromNumber(99), tradeSide: 1 } };
    const pos = { positionId: Long.fromNumber(50), price: 1.3, tradeData: { symbolId: Long.fromNumber(GBP_ID), tradeSide: 1 } };
    const rec = { position: [pos], order: [pending(1, 1.31, 'gold-scalp-a'), pending(2, 1.32, 'gold-intraday-b'), other, stranger] };
    assert.deepEqual(exposuresNow(rec, GBP_ID, known, [], [], 1000, 5000), { symbol: 3, total: 4 });
    assert.deepEqual(exposuresNow(rec, GBP_ID, known, [1], [], 1000, 5000), { symbol: 2, total: 3 });
    const sent = [
        { uuid: 'gold-intraday-b', symbolId: GBP_ID, at: 900 }, // already listed by the broker
        { uuid: 'gold-swing-new', symbolId: GBP_ID, at: 900 }, // not listed yet
        { uuid: 'gold-swing-old', symbolId: GBP_ID, at: -9000 }, // too old to be "in flight"
        { uuid: 'gold-swing-eur', symbolId: 5, at: 900 },
    ];
    assert.deepEqual(exposuresNow(rec, GBP_ID, known, [], sent, 1000, 5000), { symbol: 4, total: 6 });
    assert.deepEqual(exposuresNow(null, GBP_ID, known, [], [], 1000, 5000), { symbol: 0, total: 0 });
});

test('exposure unknown counts as full, never as zero', async () => {
    const { o } = bot(new Error('timeout'));
    const one = await o.getOpenPositions(GBP, GBP_ID);
    assert.ok(one.count >= Number.MAX_SAFE_INTEGER);
    assert.ok((await o.getOpenPositionsAllInstruments()) >= Number.MAX_SAFE_INTEGER);
});

test('helpers read Long ids and skip closing orders', () => {
    const rec = { order: [pending(3, 1.3, 'x'), { ...pending(4, 1.31, 'y'), closingOrder: true }], position: [] };
    const w = workingEntries(rec, GBP_ID);
    assert.deepEqual(w.map((e) => e.id), [3]);
    assert.equal(duplicateOf(w, 'BUY', 1.30025, 0.0003)?.id, 3);
    assert.equal(duplicateOf(w, 'SELL', 1.3, 0.0003), undefined);
});
