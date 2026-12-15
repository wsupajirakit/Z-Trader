/**
 * The day-trend rule (addendum S of tools/research/plan.md, 15 Dec 2026): with it on for an
 * instrument, an intraday proposal is traded only on the side its daily close has moved over the
 * lookback. On for gold at 60 days by default, the owner's choice of 15 Dec 2026: on gold it beat
 * the rule in training and validation and made 3.3R less on 2025-2026, the last condition
 * registered for it.
 *
 *  - domain/day-trend.ts: the setting as text, and the side of the trend from daily bars
 *  - GoldAutomateService: the guard of the round (gold at 60 days unless a setting says otherwise,
 *    intraday only, a trend that cannot be read is not traded), the daily bars it keeps, and the
 *    setting
 *
 * Uses dist/ (no broker, no network): npm run build:api && node --test test/day-trend.test.js
 */
const { test } = require('node:test');
const assert = require('node:assert/strict');
const path = require('path');

const DIST = path.join(__dirname, '..', 'dist');
const D = require(path.join(DIST, 'gold/domain/day-trend'));
const { GoldAutomateService } = require(path.join(DIST, 'gold/gold-automate.service'));
const { INSTRUMENTS } = require(path.join(DIST, 'gold/domain/instruments'));
const { RULE_DEFAULTS } = require(path.join(DIST, 'gold/domain/rule-defaults'));

const XAU = INSTRUMENTS.XAUUSD;
const EUR = INSTRUMENTS.EURUSD;
const DAY = 86_400_000;
const HOUR = 3_600_000;

/** daily bars, oldest first: one a day up to `lastOpen`, closing at closes[0], closes[1], ... */
const daily = (closes, lastOpen) => closes.map((close, i) => ({ ts: lastOpen - (closes.length - 1 - i) * DAY, close }));
/** n + 2 bars: flat at `from`, the last finished bar at `to`, then the running bar far away at `running` */
const trendBars = (n, from, to, lastOpen, running = from) => daily([...Array(n).fill(from), to, running], lastOpen);

// ---- the setting as text ----
test('the setting: "off" or instruments with a lookback; anything else cannot be read', () => {
    assert.equal(RULE_DEFAULTS.day_trend, 'XAUUSD=60', 'gold at 60 days by default');
    assert.deepEqual(D.parseDayTrend(RULE_DEFAULTS.day_trend), { XAUUSD: 60 }, 'the default is a value the bot reads');
    for (const none of ['off', 'OFF', '', '  ', undefined, null]) assert.deepEqual(D.parseDayTrend(none), {});
    assert.deepEqual(D.parseDayTrend('XAUUSD=60'), { XAUUSD: 60 });
    assert.deepEqual(D.parseDayTrend(' eurusd = 90 , XAUUSD=60 '), { EURUSD: 90, XAUUSD: 60 });
    assert.deepEqual(D.parseDayTrend('XAUUSD=5,EURUSD=250'), { XAUUSD: 5, EURUSD: 250 });
    for (const bad of ['on', 'XAUUSD', 'XAUUSD=', 'XAUUSD=60d', 'XAUUSD=4', 'XAUUSD=251', 'XAUUSD=6.5', 'BTCUSD=60', 'XAUUSD=60,', 'XAUUSD=60;EURUSD=90', 'XAUUSD=-60']) {
        assert.equal(D.parseDayTrend(bad), null, bad);
    }
    for (const notText of [60, true, {}, ['XAUUSD=60']]) assert.equal(D.parseDayTrend(notText), null, JSON.stringify(notText));
    assert.equal(D.formatDayTrend({}), 'off');
    assert.equal(D.formatDayTrend({ EURUSD: 90, XAUUSD: 60 }), 'XAUUSD=60,EURUSD=90', "in the bot's own order of instruments");
    assert.deepEqual(D.parseDayTrend(D.formatDayTrend({ USDJPY: 120, XAUUSD: 60 })), { XAUUSD: 60, USDJPY: 120 });
});

// ---- the side of the trend ----
test('the trend is the change of the daily close over the lookback, read from finished bars only', () => {
    const now = Date.parse('2026-12-15T09:00:00Z');
    const lastOpen = Date.parse('2026-12-14T22:00:00Z'); // the running bar: opened 11 hours ago
    // 5 bars at 100, the last finished one at 110, the running bar at 50: up over 5 days
    assert.equal(D.dayTrendSide(trendBars(5, 100, 110, lastOpen, 50), 5, now), 1, 'the running bar is not read');
    assert.equal(D.dayTrendSide(trendBars(5, 100, 90, lastOpen, 500), 5, now), -1);
    assert.equal(D.dayTrendSide(trendBars(5, 100, 100, lastOpen, 500), 5, now), 0, 'no change is no side');
    assert.deepEqual(D.dayTrendCloses(trendBars(5, 100, 110, lastOpen, 50), 5, now), { last: 110, earlier: 100 });

    // a bar is finished 24 hours after its open, to the millisecond
    const bars = trendBars(5, 100, 110, lastOpen, 50);
    assert.equal(D.dayTrendSide(bars, 5, lastOpen + DAY - 1), 1, 'one millisecond before the running bar ends');
    assert.equal(D.dayTrendSide(bars, 5, lastOpen + DAY), -1, 'ended: now it is the last finished bar (50 against 100)');

    // bars that open later than "now" are not there yet (a replay reads one long file)
    assert.equal(D.dayTrendSide(bars, 5, lastOpen - DAY + HOUR), 0, 'a day earlier there are too few finished bars');
    assert.equal(D.dayTrendCloses(bars, 5, lastOpen - DAY + HOUR), null);
    const long = daily([100, 105, 100, 104, 103, 102, 101, 99, 98, 50], lastOpen);
    assert.equal(D.dayTrendSide(long, 3, now), -1, '98 against 102');
    assert.equal(D.dayTrendSide(long, 3, now - 3 * DAY), 1, 'three days earlier: 102 against 100');
    assert.equal(D.dayTrendSide(long, 3, now - 4 * DAY), -1, 'four days earlier: 103 against 105');

    // too few bars: not known
    assert.equal(D.dayTrendSide([], 5, now), 0);
    assert.equal(D.dayTrendSide(trendBars(4, 100, 110, lastOpen), 5, now), 0, 'one bar short');
    assert.equal(D.dayTrendCloses(trendBars(4, 100, 110, lastOpen), 5, now), null);
});

// ---- the guard of the round ----
const ta = (over = {}) => ({
    order_type: 'BUY_STOP',
    entry: 4310.5,
    sl: 4290.5,
    tp1: 4340.5,
    tp2: null,
    rr_tp1: 1.5,
    confidence: 8,
    size: 'full',
    playbook_ref: 'intraday #2',
    reason: 'first 15m close above the Asian range',
    analysis_summary: 'first 15m close above the Asian range',
    valid_until_utc: '2026-12-15T12:00:00Z',
    near_miss: false,
    ...over,
});
const sell = (over = {}) => ta({ order_type: 'SELL_STOP', entry: 4280.5, sl: 4300.5, tp1: 4250.5, ...over });

/** a bot whose broker answers the daily bars with `state.bars` (or throws `state.error`) */
function bot(setting, state = {}) {
    const o = Object.create(GoldAutomateService.prototype);
    const calls = { daily: [], warned: [] };
    o.logger = { log() {}, warn: (m) => calls.warned.push(m), error() {}, debug() {} };
    o.overrides = new Map(setting === undefined ? [] : [['GOLD_DAY_TREND', setting]]);
    o.configService = { get: (k, d) => d };
    o.goldBuilderService = {
        dailyBars: async (p, n) => {
            calls.daily.push({ key: p.key, n });
            if (state.error) throw new Error(state.error);
            return state.bars;
        },
    };
    return { o, calls, state };
}
/** the running daily bar opened two hours ago; the close rose (or fell) over the last 60 finished bars */
const lastOpen = () => Date.now() - 2 * HOUR;
const up60 = () => trendBars(60, 4000, 4300, lastOpen()).map((b) => ({ ...b, open: b.close, high: b.close, low: b.close, volume: 1 }));
const down60 = () => trendBars(60, 4300, 4000, lastOpen());

test('nothing set: gold trades on the side of its 60-day trend, the other instruments on both sides', async () => {
    // no setting at all, and a blank one saved from the dashboard: the built-in default
    for (const setting of [undefined, '', '   ']) {
        const { o, calls } = bot(setting, { bars: down60() });
        assert.deepEqual(o.dayTrendRule(), { XAUUSD: 60 }, JSON.stringify(setting));
        const trace = { guards: {} };
        const against = await o.dropIfAgainstDayTrend('intraday', XAU, ta(), trace);
        assert.equal(against.order_type, 'NO_TRADE', 'a buy against a falling daily close');
        assert.match(against.reason, /the BUY setup is against the daily trend .* over 60 days\).*only SELL setups are traded/);
        assert.equal(trace.guards.day_trend, '60 days: down');
        const withIt = sell();
        assert.equal(await o.dropIfAgainstDayTrend('intraday', XAU, withIt, { guards: {} }), withIt, 'a sell with it');
        assert.deepEqual(calls.daily, [{ key: 'XAUUSD', n: 70 }]);
        // a pair is not in the default
        const eur = ta({ entry: 1.16, sl: 1.158, tp1: 1.163 });
        assert.equal(await o.dropIfAgainstDayTrend('intraday', EUR, eur, { guards: {} }), eur);
        assert.equal(calls.daily.length, 1, 'the broker is not asked for a pair');
    }
});

test('"off" switches it off: every proposal goes on as it is and the broker is not asked', async () => {
    for (const setting of ['off', 'OFF', ' off ']) {
        const { o, calls } = bot(setting, { bars: down60() });
        assert.deepEqual(o.dayTrendRule(), {}, setting);
        const d = ta();
        assert.equal(await o.dropIfAgainstDayTrend('intraday', XAU, d, { guards: {} }), d);
        assert.equal(calls.daily.length, 0);
    }
    // written in the environment it is off as well
    const { o, calls } = bot(undefined, { bars: down60() });
    o.configService = { get: (k, d) => (k === 'GOLD_DAY_TREND' ? 'off' : d) };
    assert.equal((await o.dropIfAgainstDayTrend('intraday', XAU, ta())).order_type, 'BUY_STOP');
    assert.equal(calls.daily.length, 0);
});

test('a value in the environment that cannot be read is the default, said once in the log', async () => {
    const { o, calls } = bot(undefined, { bars: down60() });
    o.configService = { get: (k, d) => (k === 'GOLD_DAY_TREND' ? 'XAUUSD=sixty' : d) };
    assert.deepEqual(o.dayTrendRule(), { XAUUSD: 60 });
    assert.deepEqual(o.dayTrendRule(), { XAUUSD: 60 });
    assert.deepEqual(calls.warned, ['GOLD_DAY_TREND="XAUUSD=sixty" cannot be read: the default applies (XAUUSD=60)']);
    assert.equal((await o.dropIfAgainstDayTrend('intraday', XAU, ta())).order_type, 'NO_TRADE', 'the default rule decides');
    assert.equal((await o.dropIfAgainstDayTrend('intraday', XAU, sell())).order_type, 'SELL_STOP');
    // another unreadable value is said as well; a readable one is not
    o.configService = { get: (k, d) => (k === 'GOLD_DAY_TREND' ? 'on' : d) };
    assert.deepEqual(o.dayTrendRule(), { XAUUSD: 60 });
    o.configService = { get: (k, d) => (k === 'GOLD_DAY_TREND' ? 'XAUUSD=90' : d) };
    assert.deepEqual(o.dayTrendRule(), { XAUUSD: 90 });
    assert.equal(calls.warned.length, 2);
});

test('on: a proposal with the daily trend is traded, one against it is a round without a proposal', async () => {
    const { o, calls } = bot('XAUUSD=60', { bars: up60() });
    const trace = { guards: {} };
    const buy = ta();
    assert.equal(await o.dropIfAgainstDayTrend('intraday', XAU, buy, trace), buy, 'with the trend: untouched');
    assert.equal(trace.guards.day_trend, '60 days: up');
    assert.deepEqual(calls.daily, [{ key: 'XAUUSD', n: 70 }], 'the lookback and ten bars to spare');

    const against = await o.dropIfAgainstDayTrend('intraday', XAU, sell(), trace);
    assert.equal(against.order_type, 'NO_TRADE');
    assert.deepEqual(
        [against.entry, against.sl, against.tp1, against.tp2, against.rr_tp1, against.confidence, against.valid_until_utc, against.near_miss],
        [null, null, null, null, null, 0, null, false],
    );
    assert.equal(
        against.reason,
        'intraday #2: the SELL setup is against the daily trend (the daily close rose from 4000.00 to 4300.00 over 60 days) — the day-trend rule is on for XAUUSD, so only BUY setups are traded',
    );
    assert.equal(against.analysis_summary, against.reason);
    assert.equal(against.playbook_ref, 'intraday #2');
    assert.equal(calls.daily.length, 1, 'the daily bars are kept: one read for both rounds');

    const down = bot('XAUUSD=60', { bars: down60() });
    const t2 = { guards: {} };
    assert.equal((await down.o.dropIfAgainstDayTrend('intraday', XAU, sell(), t2)).order_type, 'SELL_STOP');
    const blocked = await down.o.dropIfAgainstDayTrend('intraday', XAU, ta(), t2);
    assert.equal(blocked.order_type, 'NO_TRADE');
    assert.match(blocked.reason, /the BUY setup is against the daily trend \(the daily close fell from 4300\.00 to 4000\.00 over 60 days\).*only SELL setups are traded/);
    assert.equal(t2.guards.day_trend, '60 days: down');
});

test('it holds for intraday on the instruments named, and for nothing else', async () => {
    const { o, calls } = bot('XAUUSD=60', { bars: up60() });
    const eur = sell({ entry: 1.16, sl: 1.162, tp1: 1.157 });
    assert.equal(await o.dropIfAgainstDayTrend('intraday', EUR, eur, { guards: {} }), eur, 'another instrument trades both sides');
    for (const mode of ['scalp', 'swing', 'position']) {
        const d = sell({ playbook_ref: `${mode} #1` });
        assert.equal(await o.dropIfAgainstDayTrend(mode, XAU, d, { guards: {} }), d, mode);
    }
    const none = ta({ order_type: 'NO_TRADE', entry: null, sl: null, tp1: null, reason: 'no close outside the range yet' });
    const trace = { guards: {} };
    assert.equal(await o.dropIfAgainstDayTrend('intraday', XAU, none, trace), none, 'no proposal: nothing to decide');
    assert.equal(trace.guards.day_trend, undefined);
    assert.equal(calls.daily.length, 0, 'none of these asked the broker');

    // each instrument reads its own lookback
    const both = bot('XAUUSD=60,EURUSD=120', { bars: trendBars(120, 1.2, 1.1, lastOpen()) });
    assert.equal((await both.o.dropIfAgainstDayTrend('intraday', EUR, eur, { guards: {} })).order_type, 'SELL_STOP');
    assert.deepEqual(both.calls.daily, [{ key: 'EURUSD', n: 130 }]);
});

test('a trend that cannot be read is not traded, and the next round asks again', async () => {
    const { o, calls, state } = bot('XAUUSD=60', { error: 'cTrader trendbars 1d failed after retries: timeout' });
    const trace = { guards: {} };
    const d = await o.dropIfAgainstDayTrend('intraday', XAU, ta(), trace);
    assert.equal(d.order_type, 'NO_TRADE');
    assert.equal(
        d.reason,
        'intraday #2: the BUY setup is not traded — the day-trend rule is on for XAUUSD and its daily trend is not known (the daily bars could not be read (cTrader trendbars 1d failed after retries: timeout))',
    );
    assert.equal(trace.guards.day_trend, '60 days: not known');
    assert.equal(calls.warned.length, 1);
    assert.equal((await o.dropIfAgainstDayTrend('intraday', XAU, sell(), trace)).order_type, 'NO_TRADE', 'neither side');
    assert.equal(calls.daily.length, 2, 'a failed read is not kept');

    // the broker answers again
    state.error = null;
    state.bars = up60();
    assert.equal((await o.dropIfAgainstDayTrend('intraday', XAU, ta(), trace)).order_type, 'BUY_STOP');
    assert.equal(trace.guards.day_trend, '60 days: up');

    // too few bars, and a close that has not moved
    const few = bot('XAUUSD=60', { bars: trendBars(30, 4000, 4300, lastOpen()) });
    const short = await few.o.dropIfAgainstDayTrend('intraday', XAU, ta(), { guards: {} });
    assert.match(short.reason, /its daily trend is not known \(the broker gave 32 daily bars, too few for 60 days\)/);
    const flat = bot('XAUUSD=60', { bars: trendBars(60, 4000, 4000, lastOpen()) });
    for (const d2 of [ta(), sell()]) {
        const r = await flat.o.dropIfAgainstDayTrend('intraday', XAU, d2, { guards: {} });
        assert.match(r.reason, /its daily trend is not known \(the daily close is where it was 60 days ago \(4000\.00\)\)/);
    }
});

test('the daily bars are read again once the running bar has ended, after six hours, and for a longer lookback', async () => {
    const { o, calls, state } = bot('XAUUSD=60', { bars: up60() });
    await o.dropIfAgainstDayTrend('intraday', XAU, ta());
    await o.dropIfAgainstDayTrend('intraday', XAU, ta());
    assert.equal(calls.daily.length, 1);

    // the running bar of the kept list has ended: the list is a day old
    const kept = o.dayBars.get('XAUUSD');
    kept.bars = kept.bars.map((b) => ({ ...b, ts: b.ts - 23 * HOUR }));
    await o.dropIfAgainstDayTrend('intraday', XAU, ta());
    assert.equal(calls.daily.length, 1, 'not within ten minutes of the last read (a holiday has no new bar)');
    kept.at -= 11 * 60_000;
    state.bars = down60();
    assert.equal((await o.dropIfAgainstDayTrend('intraday', XAU, ta())).order_type, 'NO_TRADE', 'the new bars are read');
    assert.equal(calls.daily.length, 2);

    o.dayBars.get('XAUUSD').at -= 6 * HOUR + 1;
    await o.dropIfAgainstDayTrend('intraday', XAU, sell());
    assert.equal(calls.daily.length, 3, 'six hours old');

    // a longer lookback needs more bars than were kept; a shorter one does not
    o.overrides.set('GOLD_DAY_TREND', 'XAUUSD=120');
    state.bars = trendBars(120, 4300, 4000, lastOpen());
    await o.dropIfAgainstDayTrend('intraday', XAU, sell());
    assert.deepEqual(calls.daily[3], { key: 'XAUUSD', n: 130 });
    o.overrides.set('GOLD_DAY_TREND', 'XAUUSD=40');
    await o.dropIfAgainstDayTrend('intraday', XAU, sell());
    assert.equal(calls.daily.length, 4);
});

// ---- the setting ----
function settingsBot() {
    const o = Object.create(GoldAutomateService.prototype);
    o.logger = { log() {}, warn() {}, error() {}, debug() {} };
    o.overrides = new Map();
    o.configService = { get: (k, d) => d };
    o.goldGeminiService = { apiKey: 'k', config: { has_key: true }, setRuntime() {} };
    o.goldAiService = { hasKey: false, setRuntime() {} };
    o.activity = { push() {} };
    o.instruments = { active: { key: 'XAUUSD' } };
    o.runtimeEnabled = null;
    o.runtimeModes = null;
    o.runtimeInstruments = null;
    o.settingsLoaded = true;
    o.persisted = 0;
    o.persistOverrides = () => o.persisted++;
    o.getSettings = () => ({ day_trend: D.formatDayTrend(o.dayTrendRule()) });
    o.getStatus = () => ({});
    return o;
}

test('the setting is changed from the dashboard; a value the bot cannot read is refused and nothing changes', () => {
    const o = settingsBot();
    assert.deepEqual(o.dayTrendRule(), { XAUUSD: 60 }, 'the default until something is saved');
    assert.equal(o.setSettings({ day_trend: 'eurusd=90, XAUUSD=60' }).day_trend, 'XAUUSD=60,EURUSD=90');
    assert.deepEqual(o.dayTrendRule(), { XAUUSD: 60, EURUSD: 90 });
    assert.equal(o.overrides.get('GOLD_DAY_TREND'), 'XAUUSD=60,EURUSD=90');
    assert.equal(o.persisted, 1);
    for (const bad of ['on', 'XAUUSD=4', 'XAUUSD=251', 'BTCUSD=60', 'XAUUSD', 60, { XAUUSD: 60 }]) {
        assert.throws(() => o.setSettings({ day_trend: bad }), /day_trend must be "off" or a list like XAUUSD=60 \(an instrument of the bot, 5-250 days\)/, bad);
    }
    assert.throws(() => o.setSettings({ day_trend: 'off', trade_review: 'always' }), /trade_review must be/);
    assert.deepEqual(o.dayTrendRule(), { XAUUSD: 60, EURUSD: 90 }, 'one bad field: nothing applied');
    assert.equal(o.persisted, 1);
    assert.equal(o.setSettings({ day_trend: 'off' }).day_trend, 'off');
    assert.deepEqual(o.dayTrendRule(), {}, 'Off saved from the dashboard stays off: it is not "nothing set"');
    assert.equal(o.overrides.get('GOLD_DAY_TREND'), 'off');
    assert.equal(o.persisted, 2);
});

test('a blank line in the environment is the default (gold at 60 days); a rule written there is read', () => {
    const o = settingsBot();
    o.configService = { get: (k, d) => (k === 'GOLD_DAY_TREND' ? '' : d) };
    assert.deepEqual(o.dayTrendRule(), { XAUUSD: 60 });
    o.configService = { get: (k, d) => (k === 'GOLD_DAY_TREND' ? 'XAUUSD=120,GBPUSD=60' : d) };
    assert.deepEqual(o.dayTrendRule(), { XAUUSD: 120, GBPUSD: 60 });
    o.configService = { get: (k, d) => (k === 'GOLD_DAY_TREND' ? 'off' : d) };
    assert.deepEqual(o.dayTrendRule(), {});
    // the dashboard's choice comes before the environment
    o.setSettings({ day_trend: 'XAUUSD=40' });
    assert.deepEqual(o.dayTrendRule(), { XAUUSD: 40 });
});
