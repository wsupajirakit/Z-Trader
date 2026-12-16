/**
 * A waiting order must not outlive its reason.
 *
 * 2 Dec 2026: two swing SELL LIMIT orders had been waiting for 22 hours about 100 pips from the
 * market, 16 of them with the loop switched off. Nothing took a waiting order away: not the rule
 * ceasing to propose it, not the loop being stopped. It lived until its 24 hours (120 for a
 * position order) ran out, and would have filled whatever the market had become.
 *
 *  - cancelStale: a round in which the rule looked and no longer proposes the trade cancels it
 *  - cancelUnattended: the loop off for five minutes cancels every waiting entry order of the bot
 *  - cancelDeselected: a mode or instrument taken out of the selection loses its waiting orders
 *
 * Uses dist/ (no broker, no network): npm run build:api && node --test test/stale-orders.test.js
 */
const { test } = require('node:test');
const assert = require('node:assert/strict');
const path = require('path');

const DIST = path.join(__dirname, '..', 'dist');
const { GoldAutomateService } = require(path.join(DIST, 'gold/gold-automate.service'));
const { INSTRUMENTS } = require(path.join(DIST, 'gold/domain/instruments'));

const EUR = INSTRUMENTS.EURUSD;
const EUR_ID = 1;
const order = (orderId, clientOrderId, side = 2, over = {}) => ({
    orderId,
    limitPrice: 1.09691,
    clientOrderId,
    tradeData: { symbolId: EUR_ID, tradeSide: side },
    ...over,
});
const NO_TRADE = { order_type: 'NO_TRADE', reason: 'No swing setup: price is outside the pullback zone' };
const SELL = { order_type: 'SELL_LIMIT', entry: 1.09691, reason: 'pullback' };
const BUY = { order_type: 'BUY_LIMIT', entry: 1.08, reason: 'pullback' };

function bot({ orders = [], settings = {}, enabled = true, readFails = false, cancelFails = false } = {}) {
    const o = Object.create(GoldAutomateService.prototype);
    const calls = { cancelled: [], marked: [], said: [] };
    o.logger = { log() {}, warn() {}, error() {}, debug() {} };
    o.overrides = new Map(Object.entries({ GOLD_AI_MODE: 'assist', ...settings }));
    o.configService = { get: (k, d) => d };
    o.goldGeminiService = { config: { apiKey: 'x' }, hasKey: () => true };
    o.runtimeEnabled = enabled;
    o.loopOffSince = null;
    o.posMgr = new Map();
    o.flatTried = new Map();
    o.activity = { push: (level, message, mode) => calls.said.push({ level, message, mode }) };
    o.instruments = {
        cachedSymbolId: (p) => (p.key === 'EURUSD' ? EUR_ID : null),
        profileBySymbolId: (id) => (id === EUR_ID ? EUR : null),
    };
    o.ctraderService = {
        isAuthorized: true,
        getPositions: async () => {
            if (readFails) throw new Error('timeout');
            return { position: [], order: orders };
        },
        cancelOrder: async (id) => {
            if (cancelFails) throw new Error('ORDER_NOT_FOUND');
            calls.cancelled.push(id);
        },
    };
    o.ordersService = {
        findByPositionIds: async () => [],
        updateOrderStatus: async (uuid, status, details) => calls.marked.push({ uuid, status, details }),
    };
    o.aiMode = () => o.overrides.get('GOLD_AI_MODE');
    return { o, calls };
}

// ---- the rule no longer proposes it ----
test('the rule looked and found no setup: the waiting swing order is cancelled and the record says why', async () => {
    const { o, calls } = bot({ orders: [order(11, 'gold-swing-aaa')] });
    await o.cancelStale('swing', EUR, EUR_ID, NO_TRADE);
    assert.deepEqual(calls.cancelled, [11]);
    assert.equal(calls.marked[0].uuid, 'gold-swing-aaa');
    assert.equal(calls.marked[0].status, 'CANCELLED');
    assert.match(calls.marked[0].details.cancelReason, /swing rule no longer proposes this trade/);
    // and when: the trade log lists a cancelled order with its reason from that moment on
    assert.ok(calls.marked[0].details.cancelledAt instanceof Date);
    assert.ok(Math.abs(calls.marked[0].details.cancelledAt.getTime() - Date.now()) < 5_000);
    assert.match(calls.said[0].message, /cancelled the waiting SELL order @ 1\.09691/);
    assert.equal(calls.said[0].mode, 'EURUSD/swing');
});

test('the rule still proposes the same side: the order stays (the next order replaces it itself)', async () => {
    const { o, calls } = bot({ orders: [order(11, 'gold-swing-aaa')] });
    await o.cancelStale('swing', EUR, EUR_ID, SELL);
    assert.deepEqual(calls.cancelled, []);
});

test('the rule now proposes the other side: the old order goes', async () => {
    const { o, calls } = bot({ orders: [order(11, 'gold-swing-aaa')] });
    await o.cancelStale('swing', EUR, EUR_ID, BUY);
    assert.deepEqual(calls.cancelled, [11]);
    assert.match(calls.marked[0].details.cancelReason, /now proposes a BUY/);
});

test('only this mode\'s own waiting orders: other modes, other apps and closing orders are left alone', async () => {
    const { o, calls } = bot({
        orders: [
            order(11, 'gold-swing-aaa'),
            order(12, 'gold-position-bbb'),
            order(13, ''),
            order(14, 'gold-swing-ccc', 2, { closingOrder: true }),
            order(15, 'gold-swing-ddd', 2, { tradeData: { symbolId: 99, tradeSide: 2 } }),
        ],
    });
    await o.cancelStale('swing', EUR, EUR_ID, NO_TRADE);
    assert.deepEqual(calls.cancelled, [11]);
});

test('scalp and intraday keep their two-hour STOP orders; GOLD_CANCEL_STALE chooses the modes', async () => {
    const dflt = bot({ orders: [order(21, 'gold-intraday-aaa'), order(22, 'gold-scalp-bbb')] });
    await dflt.o.cancelStale('intraday', EUR, EUR_ID, NO_TRADE);
    await dflt.o.cancelStale('scalp', EUR, EUR_ID, NO_TRADE);
    assert.deepEqual(dflt.calls.cancelled, []);
    const off = bot({ orders: [order(11, 'gold-swing-aaa')], settings: { GOLD_CANCEL_STALE: 'off' } });
    await off.o.cancelStale('swing', EUR, EUR_ID, NO_TRADE);
    assert.deepEqual(off.calls.cancelled, []);
    const all = bot({ orders: [order(21, 'gold-intraday-aaa')], settings: { GOLD_CANCEL_STALE: 'swing,intraday' } });
    await all.o.cancelStale('intraday', EUR, EUR_ID, NO_TRADE);
    assert.deepEqual(all.calls.cancelled, [21]);
});

test('nothing is cancelled when the rule could not look, or while the AI may place orders of its own', async () => {
    const blind = bot({ orders: [order(11, 'gold-swing-aaa')] });
    await blind.o.cancelStale('swing', EUR, EUR_ID, { order_type: 'NO_TRADE', reason: 'Not enough 4h/1d/1h data' });
    await blind.o.cancelStale('swing', EUR, EUR_ID, { order_type: 'NO_TRADE', reason: 'TA error: x is undefined' });
    assert.deepEqual(blind.calls.cancelled, []);
    for (const mode of ['lead', 'ai_only']) {
        const ai = bot({ orders: [order(11, 'gold-swing-aaa')], settings: { GOLD_AI_MODE: mode } });
        await ai.o.cancelStale('swing', EUR, EUR_ID, NO_TRADE);
        assert.deepEqual(ai.calls.cancelled, [], mode);
    }
});

test('a broker that cannot be read, or refuses the cancel, never stops the round', async () => {
    const down = bot({ orders: [order(11, 'gold-swing-aaa')], readFails: true });
    await down.o.cancelStale('swing', EUR, EUR_ID, NO_TRADE);
    assert.deepEqual(down.calls.cancelled, []);
    const refused = bot({ orders: [order(11, 'gold-swing-aaa')], cancelFails: true });
    await refused.o.cancelStale('swing', EUR, EUR_ID, NO_TRADE);
    assert.equal(refused.calls.marked.length, 0, 'an order that is still there is not marked cancelled');
});

// ---- the loop is off ----
async function manage(o, at) {
    const real = Date.now;
    Date.now = () => at;
    try {
        await o.manageOpenPositions();
    } finally {
        Date.now = real;
    }
}
const T0 = Date.parse('2026-12-01T16:10:00Z');

test('the loop off for five minutes: every waiting entry order of the bot is cancelled, whatever its mode', async () => {
    const { o, calls } = bot({
        enabled: false,
        orders: [order(11, 'gold-swing-aaa'), order(12, 'gold-intraday-bbb', 1), order(13, ''), order(14, 'gold-swing-ccc', 2, { closingOrder: true })],
    });
    await manage(o, T0);
    await manage(o, T0 + 4 * 60_000);
    assert.deepEqual(calls.cancelled, [], 'a restart or a change of the selection takes less than five minutes');
    await manage(o, T0 + 5 * 60_000);
    assert.deepEqual(calls.cancelled, [11, 12]);
    assert.match(calls.marked[0].details.cancelReason, /loop is off/);
    assert.equal(calls.said[1].mode, 'EURUSD/intraday');
});

test('while the loop runs nothing is cancelled, and stopping it starts the five minutes afresh', async () => {
    const { o, calls } = bot({ enabled: true, orders: [order(11, 'gold-swing-aaa')] });
    await manage(o, T0);
    await manage(o, T0 + 60 * 60_000);
    assert.deepEqual(calls.cancelled, []);
    o.runtimeEnabled = false; // Stop pressed
    await manage(o, T0 + 61 * 60_000);
    await manage(o, T0 + 64 * 60_000);
    assert.deepEqual(calls.cancelled, []);
    o.runtimeEnabled = true; // Start again within the five minutes
    await manage(o, T0 + 65 * 60_000);
    o.runtimeEnabled = false;
    await manage(o, T0 + 66 * 60_000);
    await manage(o, T0 + 70 * 60_000);
    assert.deepEqual(calls.cancelled, [], 'the clock restarted at the second stop');
    await manage(o, T0 + 71 * 60_000);
    assert.deepEqual(calls.cancelled, [11]);
});

test('GOLD_CANCEL_ON_STOP=false keeps the orders', async () => {
    const { o, calls } = bot({ enabled: false, orders: [order(11, 'gold-swing-aaa')], settings: { GOLD_CANCEL_ON_STOP: 'false' } });
    await manage(o, T0);
    await manage(o, T0 + 60 * 60_000);
    assert.deepEqual(calls.cancelled, []);
});

// ---- taken out of the selection ----
// 2 Dec 2026: a profile now sets what the loop trades. Going from "intraday and swing" to "intraday"
// left the swing order waiting with the loop on: no swing round ran any more, so neither the stale
// check nor the wait cap looked at it, and the unattended rule only fires with the loop off.
function selecting({ orders, settings = {} }) {
    const { o, calls } = bot({ orders, settings, enabled: false });
    o.instruments.active = EUR;
    o.runtimeModes = ['intraday', 'swing'];
    o.runtimeInstruments = 'EURUSD';
    o.settingsLoaded = false; // a harness never writes the settings file
    o.getStatus = () => ({});
    return { o, calls };
}

test('a mode taken out of the selection loses its waiting orders at the next look at the broker; the others stay', async () => {
    const { o, calls } = selecting({ orders: [order(41, 'gold-swing-aaa'), order(42, 'gold-intraday-bbb'), order(43, 'manual-swing')] });
    o.setSelection(['intraday'], ['EURUSD']);
    o.setAutomate(true); // the loop runs: the unattended rule is out of the picture
    await o.manageOpenPositions();
    assert.deepEqual(calls.cancelled, [41]);
    assert.match(calls.marked[0].details.cancelReason, /no longer trades swing on EURUSD/);
    // once: a swing order placed by hand afterwards is not the loop's to take away
    calls.cancelled.length = 0;
    await o.manageOpenPositions();
    assert.deepEqual(calls.cancelled, []);
});

test('an instrument taken out of the selection loses its waiting orders too', async () => {
    const { o, calls } = selecting({ orders: [order(51, 'gold-swing-aaa'), order(52, 'gold-intraday-bbb')] });
    o.setSelection(['intraday', 'swing'], ['GBPUSD']);
    o.setAutomate(true);
    await o.manageOpenPositions();
    assert.deepEqual(calls.cancelled.sort(), [51, 52]);
});

test('the same selection again, or the mode selected back before the next look, cancels nothing', async () => {
    const same = selecting({ orders: [order(61, 'gold-swing-aaa')] });
    same.o.setSelection(['swing', 'intraday'], ['EURUSD']);
    same.o.setAutomate(true);
    await same.o.manageOpenPositions();
    assert.deepEqual(same.calls.cancelled, []);

    const back = selecting({ orders: [order(62, 'gold-swing-aaa')] });
    back.o.setSelection(['intraday'], ['EURUSD']);
    back.o.setSelection(['intraday', 'swing'], ['EURUSD']);
    back.o.setAutomate(true);
    await back.o.manageOpenPositions();
    assert.deepEqual(back.calls.cancelled, []);
});

test('GOLD_CANCEL_ON_STOP=false keeps the orders of a deselected mode as well', async () => {
    const { o, calls } = selecting({ orders: [order(71, 'gold-swing-aaa')], settings: { GOLD_CANCEL_ON_STOP: 'false' } });
    o.setSelection(['intraday'], ['EURUSD']);
    o.setAutomate(true);
    await o.manageOpenPositions();
    assert.deepEqual(calls.cancelled, []);
});
