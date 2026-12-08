/**
 * The bot must be able to say why it did not trade.
 *
 * 7 Dec 2026: the loop ran on the server for a whole day with "Port $50 · high risk" and sent no
 * order. Nothing was wrong (that profile fills on about two weekdays in three), but nothing said
 * so either: every round ends with a reason, and the reasons were spread over some five hundred
 * log lines and archive files a day. The owner's reading was "it is broken".
 *
 *  - every way a round can end is put in a class, with the same plain label each time
 *  - the tally answers per UTC day and mode: rounds, rounds in which it could trade, orders, and
 *    what stopped the rest, most frequent first
 *  - when the intraday window closes the bot says what it did with it, once
 *
 * Uses dist/ (no broker, no network): npm run build:api && node --test test/round-tally.test.js
 */
const { test } = require('node:test');
const assert = require('node:assert/strict');
const path = require('path');

const DIST = path.join(__dirname, '..', 'dist');
const { classifyOutcome, RoundTally, modeLine, utcDay } = require(path.join(DIST, 'gold/domain/round-tally'));
const { GoldAutomateService } = require(path.join(DIST, 'gold/gold-automate.service'));

// ---- the outcomes runMode() really produces ----
const REAL = [
    ['order sent: gold-intraday-1765101600000', 'order'],
    ['awaiting-approval:ab12cd34', 'awaiting_approval'],
    ['no-trade: No 15m bar has closed outside the Asian range yet — wait for a break confirmed by a closed bar first (avoid false breakout)', 'no_setup'],
    ['no-trade: A bar closed through the upper side but the 1H direction conflicts (EMA20 < EMA50) — not chasing (intraday #5)', 'no_setup'],
    ['no-trade: break on the lower side but price is above EMA200(1h) 1.08512 — against the macro filter', 'no_setup'],
    ['no-trade: AI veto: VETO due to duplicate exposure and news blackout.', 'ai_veto'],
    ['skipped: cTrader not authorized', 'not_connected'],
    ['skipped: outside the intraday window (02:30–07:00 ET)', 'outside_window'],
    ['skipped: outside the scalp window (02:00-05:00 ET)', 'outside_window'],
    ['skipped: Friday afternoon ET — no new trades before the weekly close', 'outside_window'],
    ['skipped: news blackout 08:00-09:00 ET (US data 08:30)', 'news'],
    ['skipped: Forex closed for the weekend (Saturday) — reopens Sunday 17:00 ET', 'market_closed'],
    ['skipped: Gold daily break 17:00–18:00 ET (rollover, wide spread) — reopens in 12m', 'market_closed'],
    ['skipped: XAUUSD does not enable mode swing — the minimum 0.01 lot risks more than the per-trade budget with a wide SL', 'mode_off'],
    ['skipped: USDJPY has 1 open exposures (open positions + pending orders) >= limit 1', 'slot_taken'],
    ['skipped: all instruments combined have 1 open exposures >= total limit 1', 'slot_taken'],
    ['skipped: all instruments combined now have 1 open exposures >= total limit 1 — another order went out while this round was running', 'slot_taken'],
    ['skipped: scalp limit of 1 trades/day reached', 'slot_taken'],
    ['skipped: the balance 9.40 USD is below the account floor of 10 USD — no new trades until the floor is changed', 'floor'],
    ['skipped: daily loss -15.20 USD <= -15 (daily stop)', 'daily_stop'],
    ['skipped: loss cooldown — SL was just hit, waiting 12 more min (1 bars of 15m)', 'cooldown'],
    ["skipped: could not check today's P&L (deal list timed out twice) — no trading until it can be checked", 'data'],
    ['skipped: confidence 5 < 6', 'low_confidence'],
    ['skipped: SL width 0.00612 → actual risk $6 at 0.01 lot exceeds the budget $5 (even the 0.01 min lot exceeds it)', 'over_budget'],
    ['skipped: intraday #2 already placed on the BUY side today — one breakout trade per side per day', 'order_skipped'],
    ['skipped: the same setup is already working (pending 123 SELL @ 1.3119)', 'order_skipped'],
    ['skipped: price 1.08702 already ran 0.00061 past the BUY_STOP level 1.08641 (over 25% of the SL distance) — not chasing', 'order_skipped'],
    ['skipped: holding a SELL on USDJPY costs about 12.0 pips of swap over a typical 7-night hold (0.21R of the stop, limit 0.1R) — not taken', 'order_skipped'],
    ['rejected: SL on the wrong side of the entry', 'rejected'],
    ['error: socket hang up', 'error'],
];

test('every way a round ends is put in a class', () => {
    for (const [outcome, kind] of REAL) assert.equal(classifyOutcome(outcome).kind, kind, outcome);
    assert.equal(classifyOutcome('skipped: something nobody has seen yet').kind, 'other');
});

test('the same reason gets the same label whatever the prices and the side', () => {
    const a = classifyOutcome('no-trade: break on the lower side but price is above EMA200(1h) 1.08512 — against the macro filter');
    const b = classifyOutcome('no-trade: break on the upper side but price is below EMA200(1h) 159.412 — against the macro filter');
    assert.equal(a.label, b.label);
    assert.doesNotMatch(a.label, /\d/, 'no price in a label');
    const c = classifyOutcome('skipped: SL width 0.00612 → actual risk $6 at 0.01 lot exceeds the budget $5 (even the 0.01 min lot exceeds it)');
    assert.equal(c.label, 'the stop is too wide for the risk budget, even at the smallest lot');
});

// ---- the tally ----
const at = (hhmm, day = '2026-12-07') => new Date(`${day}T${hhmm}:00Z`);
function aDayWithoutATrade() {
    const t = new RoundTally();
    // before the window: 30 rounds that could not trade
    for (let i = 0; i < 30; i++) t.record(at('03:00'), 'intraday', 'EURUSD', 'skipped: outside the intraday window (02:30–07:00 ET)');
    // inside it: 18 rounds on three pairs, none an order
    for (let i = 0; i < 9; i++) t.record(at('08:00'), 'intraday', 'EURUSD', 'no-trade: No 15m bar has closed outside the Asian range yet — wait for a break confirmed by a closed bar first (avoid false breakout)');
    for (let i = 0; i < 5; i++) t.record(at('09:00'), 'intraday', 'GBPUSD', 'no-trade: A bar closed through the upper side but the 1H direction conflicts (EMA20 < EMA50) — not chasing (intraday #5)');
    for (let i = 0; i < 3; i++) t.record(at('10:00'), 'intraday', 'XAUUSD', 'skipped: SL width 9.20 → actual risk $9 at 0.01 lot exceeds the budget $5 (even the 0.01 min lot exceeds it)');
    t.record(at('10:15'), 'intraday', 'USDJPY', 'no-trade: No 15m bar has closed outside the Asian range yet — wait for a break confirmed by a closed bar first (avoid false breakout)');
    for (let i = 0; i < 6; i++) t.record(at('11:00'), 'swing', 'EURUSD', 'no-trade: No swing setup: price is outside the pullback zone');
    return t;
}

test('a day without an order: rounds, the rounds that could trade, and what stopped them, most frequent first', () => {
    const s = aDayWithoutATrade().summary('2026-12-07');
    assert.equal(s.rounds, 54);
    assert.equal(s.orders, 0);
    const intraday = s.modes.find((m) => m.mode === 'intraday');
    assert.equal(intraday.rounds, 48);
    assert.equal(intraday.eligible, 18, 'the 30 rounds outside the window are not rounds it could trade in');
    assert.deepEqual(intraday.reasons.map((r) => [r.kind, r.count]), [['no_setup', 10], ['no_setup', 5], ['over_budget', 3], ['outside_window', 30]]);
    assert.deepEqual(intraday.reasons[0].instruments, { EURUSD: 9, USDJPY: 1 });
    assert.match(intraday.reasons[2].example, /exceeds the budget \$5/, 'the full text of the latest one is kept');
    assert.deepEqual(s.modes.map((m) => m.mode), ['intraday', 'swing'], 'modes in their usual order');
    assert.match(s.headline, /^No order on 2026-12-07 \(UTC\)\. intraday: no order in 18 rounds it could trade in \(10× No Nm bar has closed outside the Asian range yet; 5× A bar closed through the one side but the NH direction conflicts/);
    assert.match(s.headline, /swing: no order in 6 rounds it could trade in/);
});

test('a day with an order says so, and a day without a round says the loop was off', () => {
    const t = aDayWithoutATrade();
    t.record(at('10:30'), 'intraday', 'EURUSD', 'order sent: gold-intraday-1');
    const s = t.summary('2026-12-07');
    assert.equal(s.orders, 1);
    assert.match(s.headline, /^1 order sent on 2026-12-07 \(UTC\)\. intraday: 1 order sent in 19 rounds/);
    const none = t.summary('2026-12-06');
    assert.equal(none.rounds, 0);
    assert.match(none.headline, /No round ran on 2026-12-06 \(UTC\): the loop was off or the service was down/);
});

test('a mode whose every round fell outside its time says that, not "no order"', () => {
    const t = new RoundTally();
    for (let i = 0; i < 4; i++) t.record(at('20:00'), 'intraday', 'EURUSD', 'skipped: outside the intraday window (02:30–07:00 ET)');
    assert.equal(modeLine(t.summary('2026-12-07').modes[0]), 'intraday: none of its 4 rounds fell in a time it may trade');
});

test('the tally survives a restart, keeps two weeks, and ignores a file that is not one', () => {
    const t = aDayWithoutATrade();
    const back = RoundTally.fromJSON(JSON.parse(JSON.stringify(t.toJSON())));
    assert.deepEqual(back.summary('2026-12-07'), t.summary('2026-12-07'));
    const many = new RoundTally(14);
    for (let d = 1; d <= 20; d++) many.record(new Date(Date.UTC(2026, 10, d, 9)), 'swing', 'EURUSD', 'no-trade: nothing');
    assert.equal(many.knownDays().length, 14);
    assert.equal(many.knownDays()[0], '2026-11-07');
    for (const junk of [null, [], 'x', { nonsense: 1 }, { '2026-12-07': { intraday: { broken: { n: 'three' } } } }]) {
        assert.deepEqual(RoundTally.fromJSON(junk).knownDays(), []);
    }
    assert.equal(utcDay(new Date('2026-12-07T23:59:59Z')), '2026-12-07');
});

// ---- in the bot ----
function bot({ enabled = true } = {}) {
    const o = Object.create(GoldAutomateService.prototype);
    const out = { log: [], activity: [], telegram: [] };
    o.logger = { log: (m) => out.log.push(String(m)), warn: (m) => out.log.push(`WARN ${m}`), error() {}, debug() {} };
    o.activity = { push: (level, message) => out.activity.push({ level, message }) };
    o.telegramService = { notifyInfo: async (m) => out.telegram.push(m) };
    o.configService = { get: (k, d) => d };
    o.overrides = new Map();
    o.runtimeEnabled = enabled;
    o.settingsLoaded = false; // a harness never writes the tally file
    return { o, out };
}
const EUR = { key: 'EURUSD' };
const OUTSIDE = 'skipped: outside the intraday window (02:30–07:00 ET)';
const NO_BREAK = 'no-trade: No 15m bar has closed outside the Asian range yet — wait for a break confirmed by a closed bar first (avoid false breakout)';

test('when the intraday window closes the bot says what it did with it, once, and on Telegram while the loop runs', () => {
    const { o, out } = bot();
    o.noteRound('intraday', EUR, OUTSIDE, at('05:00')); // before the window opens: nothing to say yet
    assert.equal(out.activity.length, 0);
    for (let i = 0; i < 4; i++) o.noteRound('intraday', EUR, NO_BREAK, at('08:00'));
    o.noteRound('intraday', EUR, OUTSIDE, at('12:00')); // the window has just closed
    o.noteRound('intraday', EUR, OUTSIDE, at('12:15'));
    const said = out.activity.filter((a) => /window has closed/.test(a.message));
    assert.equal(said.length, 1, 'once a day');
    assert.equal(said[0].level, 'warn', 'a day without an order stands out');
    assert.match(said[0].message, /The intraday window has closed for 2026-12-07 \(UTC\) · intraday: no order in 4 rounds it could trade in \(4× No Nm bar has closed outside the Asian range yet\)/);
    assert.equal(out.telegram.length, 1);
    assert.ok(out.log.some((l) => /window has closed/.test(l)));
});

test('with the loop off (single rounds by hand) nothing goes to Telegram', () => {
    const { o, out } = bot({ enabled: false });
    o.noteRound('intraday', EUR, NO_BREAK, at('08:00'));
    o.noteRound('intraday', EUR, OUTSIDE, at('12:00'));
    assert.equal(out.telegram.length, 0);
    assert.equal(out.activity.filter((a) => /window has closed/.test(a.message)).length, 1);
});

test('the first round of a new day reports the day before; why() answers for any day it knows', () => {
    const { o, out } = bot();
    for (let i = 0; i < 3; i++) o.noteRound('swing', EUR, 'no-trade: No swing setup: price is outside the pullback zone', at('09:00'));
    o.noteRound('swing', EUR, 'order sent: gold-swing-1', at('10:00'));
    o.noteRound('swing', EUR, 'no-trade: No swing setup: price is outside the pullback zone', at('00:05', '2026-12-08'));
    assert.ok(out.log.some((l) => /^Day summary · 1 order sent on 2026-12-07 \(UTC\)\. swing: 1 order sent in 4 rounds/.test(l)));
    const why = o.why('2026-12-07');
    assert.equal(why.orders, 1);
    assert.deepEqual(why.days, ['2026-12-07', '2026-12-08']);
    assert.equal(why.loop_enabled, true);
    assert.equal(o.why('not-a-day').day, why.today, 'anything that is not a date means today');
});

test('a failure in the tally never reaches the round', () => {
    const { o } = bot();
    o.activity = null; // would throw inside
    o.noteRound('intraday', EUR, NO_BREAK, at('08:00'));
    assert.doesNotThrow(() => o.noteRound('intraday', EUR, OUTSIDE, at('12:00')));
});

// ---- what goes to Telegram when there is no order ----
// Every no-trade and every skipped round used to be sent, under the heading of a sent order. With
// "Port $50 · high risk" on 7 Dec that was about fifty "Order Executed Successfully! ... SKIPPED"
// messages for swing trades whose stop did not fit the budget, and not one order.
function notifier() {
    const { o, out } = bot();
    out.order = [];
    o.telegramService = { notifyInfo: async (m) => out.telegram.push(m), notifyOrderSuccess: async (m) => out.order.push(m) };
    o.assistLines = () => [];
    return { o, out };
}
const SWING = { order_type: 'SELL_LIMIT', entry: 1.0921, sl: 1.1008, tp1: 1.079, rr_tp1: 1.5, confidence: 7, size: 'full', reason: 'pullback', analysis_summary: 'summary' };
const P = { key: 'EURUSD', emoji: '' };

test('a skipped or no-trade round is said once a day per instrument, mode and reason, never under the order heading', async () => {
    const { o, out } = notifier();
    const budget = (w) => `skipped: SL width ${w} → actual risk $9 at 0.01 lot exceeds the budget $5 (even the 0.01 min lot exceeds it)`;
    for (const w of ['0.00870', '0.00871', '0.00902']) await o.notifyNoOrder('swing', SWING, 'SKIPPED (too wide)', P, budget(w));
    assert.equal(out.telegram.length, 1, 'the same reason three hours running: one message');
    assert.equal(out.order.length, 0, 'never "Order Executed Successfully!"');
    assert.match(out.telegram[0], /\[EURUSD SWING\] SKIPPED/);
    await o.notifyNoOrder('swing', SWING, 'SKIPPED (too wide)', { key: 'GBPUSD', emoji: '' }, budget('0.01100'));
    await o.notifyNoOrder('intraday', { ...SWING, order_type: 'NO_TRADE' }, 'NO-TRADE', P, 'no-trade: No 15m bar has closed outside the Asian range yet');
    assert.equal(out.telegram.length, 3, 'another instrument, another reason: said');
});

test('an AI veto and invalid levels are said every time; a sent order keeps its heading', async () => {
    const { o, out } = notifier();
    for (let i = 0; i < 2; i++) await o.notifyNoOrder('swing', { ...SWING, order_type: 'NO_TRADE' }, 'NO-TRADE', P, 'no-trade: AI veto: news in ten minutes');
    for (let i = 0; i < 2; i++) await o.notifyNoOrder('swing', SWING, 'REJECTED (SL on the wrong side)', P, 'rejected: SL on the wrong side');
    assert.equal(out.telegram.length, 4);
    await o.notify('swing', SWING, 'ORDER SENT (gold-swing-1)', P);
    assert.equal(out.order.length, 1);
    assert.equal(out.telegram.length, 4);
});

