/**
 * Three things the server's own log of 7 Dec 2026 showed (a day with "Port $50 · high risk", no order).
 *
 *  1. The AI was asked 36 times about swing trades that were then skipped because their stop did
 *     not fit the risk budget: 13,000 tokens each, and most of the day's quota of 50 calls. A trade
 *     the budget refuses is refused whatever the AI answers, so it is not asked.
 *  2. "Telegram Bot Token or Chat ID not configured" was logged for every notification: 140 lines
 *     of a log export that holds 2,000. It is said once.
 *  3. Between 17:00 and 18:00 New York (the rollover, when quotes stop for minutes at a time) the
 *     price subscription was torn down and set up again 51 times. A quiet feed in that hour is
 *     not a broken feed.
 *
 * Uses dist/ (no broker, no network): npm run build:api && node --test test/server-log-findings.test.js
 */
const { test } = require('node:test');
const assert = require('node:assert/strict');
const path = require('path');

const DIST = path.join(__dirname, '..', 'dist');
const { GoldAutomateService } = require(path.join(DIST, 'gold/gold-automate.service'));
const { TelegramService } = require(path.join(DIST, 'telegram/telegram.service'));
const { INSTRUMENTS } = require(path.join(DIST, 'gold/domain/instruments'));
const { inRollover } = require(path.join(DIST, 'gold/domain/market-hours'));

const EUR = INSTRUMENTS.EURUSD;

// ---- 1. no AI call for a trade the budget refuses ----
function sized(budget) {
    const o = Object.create(GoldAutomateService.prototype);
    o.overrides = new Map([['GOLD_RISK_USD_PER_TRADE', String(budget)]]);
    o.configService = { get: (k, d) => d };
    o.logger = { log() {}, warn() {}, error() {}, debug() {} };
    return o;
}
// the swing proposal of 7 Dec, 06:00 UTC: SELL_LIMIT with a stop 91.7 pips away
const WIDE = { order_type: 'SELL_LIMIT', entry: 1.08869, sl: 1.09786, tp1: 1.06853, size: 'full', confidence: 7 };
const NARROW = { ...WIDE, sl: 1.09089 }; // 22 pips: $2.20 at 0.01 lot

test('a trade whose own stop does not fit the budget is not put to the AI', () => {
    const why = sized(5).skipBeforeAi(WIDE, null, EUR);
    assert.match(why, /actual risk \$9 at 0\.01 lot exceeds the budget \$5/);
});

test('a trade that fits, a no-trade, and the same trade on a larger budget go on to the AI as before', () => {
    assert.equal(sized(5).skipBeforeAi(NARROW, null, EUR), null);
    assert.equal(sized(5).skipBeforeAi({ order_type: 'NO_TRADE', entry: null, sl: null }, null, EUR), null);
    assert.equal(sized(100).skipBeforeAi(WIDE, null, EUR), null, 'on a larger budget the lot follows the stop');
});

// ---- 2. Telegram not configured is said once ----
test('without a Telegram token the warning is logged once, however many notifications follow', async () => {
    const svc = new TelegramService({ get: () => '' });
    const warned = [];
    svc.logger = { warn: (m) => warned.push(m), log() {}, error() {} };
    for (let i = 0; i < 5; i++) await svc.notifyInfo(`summary ${i}`);
    await svc.notifyError('something');
    await svc.notifyOrderSuccess('an order');
    assert.equal(warned.length, 1);
    assert.match(warned[0], /TELEGRAM_BOT_TOKEN, TELEGRAM_CHAT_ID/);
});

// ---- 3. the rollover hour ----
test('the rollover is 16:55 to 18:05 New York, summer and winter', () => {
    assert.equal(inRollover(new Date('2026-12-07T22:30:00Z')), true, '17:30 New York in winter');
    assert.equal(inRollover(new Date('2026-12-07T21:54:00Z')), false, '16:54');
    assert.equal(inRollover(new Date('2026-12-07T21:55:00Z')), true, '16:55');
    assert.equal(inRollover(new Date('2026-12-07T23:05:00Z')), false, '18:05');
    assert.equal(inRollover(new Date('2026-07-07T21:30:00Z')), true, '17:30 New York in summer');
    assert.equal(inRollover(new Date('2026-12-07T10:00:00Z')), false, 'the London morning');
});

function feed(now) {
    const o = Object.create(GoldAutomateService.prototype);
    const calls = [];
    o.logger = { log() {}, warn: (m) => calls.push(`warn ${m}`), error() {}, debug() {} };
    o.activity = { push() {} };
    o.instruments = { resolveSymbolId: async () => 1 };
    o.ticks = new Map([['EURUSD', { bid: 1.0865, ask: 1.0866, at: now - 3 * 60_000 }]]); // no tick for three minutes
    o.spotSubscribed = new Map([['EURUSD', true]]);
    o.spotSymbolId = new Map();
    o.lastSpotResubAt = new Map();
    o.ctraderService = { unsubscribeSpots: async () => calls.push('unsubscribe'), subscribeSpots: async () => calls.push('subscribe') };
    return { o, calls };
}

test('a feed that is quiet in the rollover hour is left alone; the same silence in the London morning is re-subscribed', async (t) => {
    const rollover = Date.parse('2026-12-07T22:30:00Z'); // Monday 17:30 New York
    t.mock.timers.enable({ apis: ['Date'], now: rollover });
    const quiet = feed(rollover);
    await quiet.o.ensureSpotSubscriptionFor(EUR);
    assert.deepEqual(quiet.calls, []);

    const morning = Date.parse('2026-12-07T09:00:00Z'); // Monday 04:00 New York
    t.mock.timers.setTime(morning);
    const stale = feed(morning);
    await stale.o.ensureSpotSubscriptionFor(EUR);
    assert.deepEqual(stale.calls.filter((c) => !c.startsWith('warn')), ['unsubscribe', 'subscribe']);
    assert.ok(stale.calls.some((c) => /stale for 3 min/.test(c)));
});
