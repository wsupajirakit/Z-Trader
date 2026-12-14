/**
 * Intraday sessions (src/gold/domain/intraday-sessions.ts): the hours intraday trades in are a
 * choice of sessions, each breaking its own range. London open alone is the rule as it has always
 * traded; where two selected sessions cover the same minute, London open keeps its hours.
 *
 * Uses dist/ (no broker, no network): npm run build:api && node --test test/intraday-sessions.test.js
 */
const { test } = require('node:test');
const assert = require('node:assert/strict');
const path = require('path');

const DIST = path.join(__dirname, '..', 'dist');
const S = require(path.join(DIST, 'gold/domain/intraday-sessions'));
const { INSTRUMENTS } = require(path.join(DIST, 'gold/domain/instruments'));
const { sessionBlock, sessionGate } = require(path.join(DIST, 'gold/domain/session-gate'));
const { strips } = require(path.join(DIST, 'gold/domain/trade-schedule'));
const { GoldTaService } = require(path.join(DIST, 'gold/analysis/gold-ta.service'));
const { enrich } = require(path.join(DIST, 'gold/domain/indicators'));

const EUR = INSTRUMENTS.EURUSD;
const utc = (...a) => Date.UTC(...a);
const hm = (h, m = 0) => h * 60 + m;

test('the sessions: London open is the rule as it trades, the others are the six hours before them', () => {
    assert.deepEqual([...S.DEFAULT_INTRADAY_SESSIONS], ['london']);
    assert.deepEqual(S.INTRADAY_SESSIONS.london.range, S.ASIAN_RANGE);
    assert.deepEqual(S.sessionWindow('london', EUR.session), EUR.session.intradayWindow);
    const ny = S.INTRADAY_SESSIONS['new-york-open'];
    assert.deepEqual(ny.range, { clock: 'ny', endMin: hm(9), hours: 6 });
    assert.deepEqual(ny.window, [hm(9, 10), hm(12)]);
    assert.equal(ny.rangeName, '03:00–09:00 New York range');
    assert.equal(S.INTRADAY_SESSIONS['pre-london'].rangeName, '18:00–00:00 New York range');
    assert.deepEqual(S.INTRADAY_SESSIONS['new-york-close'].window, [hm(15, 10), hm(16, 50)], 'ends before the rollover');
    // no two of the added sessions share a minute: only London open overlaps its neighbours
    const added = S.INTRADAY_SESSION_KEYS.filter((k) => k !== 'london').map((k) => S.INTRADAY_SESSIONS[k].window);
    added.sort((a, b) => a[0] - b[0]);
    for (let i = 1; i < added.length; i++) assert.ok(added[i][0] >= added[i - 1][1], 'the day-map sessions do not overlap');
});

test('a selection is read from a setting or a list, kept in day order, and refused when a name is unknown', () => {
    assert.deepEqual(S.parseIntradaySessions('new-york-open, London'), ['london', 'new-york-open']);
    assert.deepEqual(S.parseIntradaySessions(['london', 'asia-open', 'london']), ['asia-open', 'london']);
    assert.equal(S.parseIntradaySessions('london,tokyo'), null);
    assert.equal(S.parseIntradaySessions(''), null);
    assert.equal(S.parseIntradaySessions([]), null);
});

test('two sessions on one minute: London open keeps its hours, the other trades what is left of its own', () => {
    const picked = ['pre-london', 'london', 'london-midday'];
    const at = (h, m, rule) => S.sessionAt(picked, EUR.session, hm(h, m), rule)?.key ?? null;
    assert.equal(at(0, 5), null, 'before the first session');
    assert.equal(at(1, 0), 'pre-london');
    assert.equal(at(2, 45), 'london', 'Pre-London runs to 03:00, London open takes its own 02:30');
    assert.equal(at(6, 30), 'london', 'London midday opens 06:10, London open keeps to 07:00');
    assert.equal(at(7, 0), 'london-midday');
    assert.equal(at(9, 0), null, 'after the last session');
    assert.deepEqual(S.sessionSlices(picked, EUR.session), [
        { key: 'pre-london', from: hm(0, 10), to: hm(2, 30) },
        { key: 'london', from: hm(2, 30), to: hm(7) },
        { key: 'london-midday', from: hm(7), to: hm(9) },
    ]);
    // without London open each of the two trades all of its own hours
    assert.deepEqual(S.sessionSlices(['pre-london', 'london-midday'], EUR.session), [
        { key: 'pre-london', from: hm(0, 10), to: hm(3) },
        { key: 'london-midday', from: hm(6, 10), to: hm(9) },
    ]);
    // the rules that were measured against it (addendum Q)
    assert.equal(at(2, 45, 'first'), 'pre-london');
    assert.equal(at(6, 30, 'first'), 'london');
    assert.equal(at(2, 45, 'last'), 'london');
    assert.equal(at(6, 30, 'last'), 'london-midday');
    assert.deepEqual(
        S.sessionsAt(picked, EUR.session, hm(2, 45), 'both').map((x) => x.key),
        ['pre-london', 'london'],
    );
    assert.equal(S.OVERLAP_RULE, 'classic');
});

test('the gate opens in the hours of every selected session and nowhere else', () => {
    const picked = ['asia-open', 'london', 'new-york-open'];
    assert.deepEqual(S.intradayWindows(picked, EUR.session), [
        [hm(2, 30), hm(7)],
        [hm(9, 10), hm(12)],
        [hm(18, 10), hm(21)],
    ]);
    assert.deepEqual(S.intradayWindows(['pre-london', 'london', 'london-midday'], EUR.session), [[hm(0, 10), hm(9)]]);
    const s = S.withIntradaySessions(EUR.session, picked);
    const TUE = 2;
    assert.equal(sessionBlock('intraday', s, hm(3), TUE), null);
    assert.equal(sessionBlock('intraday', s, hm(10), TUE), null, 'New York open');
    assert.equal(sessionBlock('intraday', s, hm(19), TUE), null, 'Asia open');
    assert.equal(
        sessionBlock('intraday', s, hm(13), TUE),
        'outside the intraday window (02:30–07:00 / 09:10–12:00 / 18:10–21:00 ET)',
    );
    // the instrument's own rules still close it: the news hour and the Friday cutoff
    assert.match(sessionBlock('intraday', S.withIntradaySessions(EUR.session, ['london-midday']), hm(8, 30), TUE), /news/i);
    assert.match(sessionBlock('intraday', s, hm(19), 5), /^Friday afternoon/);
    // London open alone is the instrument as it is
    assert.equal(sessionBlock('intraday', EUR.session, hm(10), TUE), 'outside the intraday window (02:30–07:00 ET)');
    assert.equal(sessionBlock('intraday', EUR.session, hm(3), TUE), null);
    // swing has no window, whatever is selected
    assert.equal(sessionBlock('swing', s, hm(13), TUE), null);
});

test('the schedule follows the selection: when it resumes, and the 24-hour strip', () => {
    // Tuesday 1 Dec 2026 13:00 New York (18:00 UTC): London open alone resumes on Wednesday 02:30
    const now = new Date(utc(2026, 11, 1, 18, 0));
    assert.equal(sessionGate('intraday', EUR.session, EUR.hours, now).resumesAt.toISOString(), '2026-12-02T07:30:00.000Z');
    // with Asia open selected it resumes the same evening, 18:10 New York
    const s = S.withIntradaySessions(EUR.session, ['asia-open', 'london']);
    assert.equal(sessionGate('intraday', s, EUR.hours, now).resumesAt.toISOString(), '2026-12-01T23:10:00.000Z');
    // one slot an hour from 13:00 New York: closed until 18:10, so the 19:00 and 20:00 slots trade
    const strip = strips({ ...EUR, session: s }, ['intraday'], now, 9, 60).modes.intraday;
    assert.equal(strip, 'XXXXXXTTX');
});

test('the first break is counted per range: the UTC day for London open, the range itself for another session', () => {
    // 21:30 New York on 30 June = 01:30 UTC on 1 July: the Asia-midday range (15:00–21:00) ended 01:00 UTC
    const late = utc(2026, 6, 1, 1, 30);
    const midday = S.INTRADAY_SESSIONS['asia-midday'];
    assert.equal(S.breakPeriod(midday, late), 'asia-midday@2026-07-01T01:00Z');
    // the same range two hours later, still the same period although nothing else changed
    assert.equal(S.breakPeriod(midday, late + 2 * 3_600_000), 'asia-midday@2026-07-01T01:00Z');
    // Asia open in summer: its range ends 22:00 UTC and its entries cross UTC midnight in one period
    const open = S.INTRADAY_SESSIONS['asia-open'];
    assert.equal(S.breakPeriod(open, utc(2026, 5, 30, 23, 0)), 'asia-open@2026-06-30T22:00Z');
    assert.equal(S.breakPeriod(open, utc(2026, 6, 1, 0, 30)), 'asia-open@2026-06-30T22:00Z');
    // the next day's range is a new period
    assert.equal(S.breakPeriod(open, utc(2026, 6, 1, 23, 0)), 'asia-open@2026-07-01T22:00Z');
    assert.equal(S.breakPeriod(S.INTRADAY_SESSIONS.london, utc(2026, 6, 1, 8, 0)), '2026-07-01');
});

test('the rule breaks the range it is given and names it: New York open trades the 03:00–09:00 range', () => {
    // Wednesday 11 Nov 2026 14:45 UTC = 09:45 New York (winter): the range is 08:00–14:00 UTC
    const NOW = utc(2026, 10, 11, 14, 45);
    const R0 = utc(2026, 10, 11, 8, 0);
    const R1 = utc(2026, 10, 11, 14, 0);
    const series = (ms, n, shape) => {
        const bars = [];
        for (let i = 0; i < n; i++) {
            const ts = NOW - (n - i) * ms;
            const c = shape(ts, i);
            const span = ms === 900_000 ? 0.0006 : 0.003;
            bars.push({ ts, open: c - span * 0.8, high: c, low: c - span, close: c, volume: 100 });
        }
        return enrich(bars);
    };
    // 15m: quiet in the range, then a close above it; before the range it swung wider and higher,
    // so that close is still inside the Asian range of the day (23:00–07:00 UTC)
    const quiet = (i) => 1.1 + 0.001 * Math.sin(i / 3);
    const m15 = series(900_000, 300, (ts, i) =>
        ts < R0 ? 1.102 + 0.004 * Math.sin(i / 4) : ts < R1 ? quiet(i) : 1.1014,
    );
    const h1 = series(3_600_000, 400, (ts, i) => 1.06 + (0.04 * i) / 400);
    const data = { eurusd_15m: m15, eurusd_30m: m15, eurusd_1h: h1 };
    const ta = new GoldTaService();
    ta.logger = { log() {}, warn() {}, error() {}, debug() {} };
    const real = Date.now;
    Date.now = () => NOW;
    try {
        const ny = S.INTRADAY_SESSIONS['new-york-open'];
        const d = ta.analyze('intraday', data, { rrMin: 1.8, sizeCap: null, profile: EUR, range: ny.range, rangeName: ny.rangeName });
        assert.equal(d.order_type, 'BUY_STOP', d.reason);
        assert.equal(d.playbook_ref, 'intraday #2');
        assert.match(d.analysis_summary, /The 03:00–09:00 New York range 1\.09/);
        const edge = Math.max(...m15.filter((b) => b.ts >= R0 && b.ts < R1).map((b) => b.high));
        assert.ok(d.sl < edge, `the stop ${d.sl} is beyond the broken edge ${edge} of that range`);
        // the same bars on the Asian range (London open): price is inside it, nothing to trade
        const classic = ta.analyze('intraday', data, { rrMin: 1.8, sizeCap: null, profile: EUR });
        assert.equal(classic.order_type, 'NO_TRADE');
        assert.match(classic.reason, /outside the Asian range/);
    } finally {
        Date.now = real;
    }
});
