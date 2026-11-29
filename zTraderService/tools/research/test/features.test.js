'use strict';
// lib/features.js: day features known at the first bar of FX day d (computed from days strictly
// before d) and intraday helpers known at bar i. The hand examples use one 5-minute bar per
// weekday at 15:00 UTC, so FX day k is bar k and its daily OHLC is that bar.

const test = require('node:test');
const assert = require('node:assert/strict');
const {
    utc, dayId, makeBars, seqBars, weekdayBars, near, randomFxWeeks, randomWeekdays,
    truncateBars, perturbAfter, dayOfBar, DAY_FEATURES, CALENDAR_FEATURES, dayValue, rangeValue,
} = require('./helpers');
const { fxDays } = require('../lib/data');
const features = require('../lib/features');

const { buildDayFeatures, atrAt, erAt, rangeOf, sessionOpenIdx } = features;
const NY = 'America/New_York';
const LON = 'Europe/London';
const TYO = 'Asia/Tokyo';
const MON_2024_01_08 = utc(2024, 1, 8);

function isNaNValue(v) {
    return typeof v === 'number' && Number.isNaN(v);
}

function features1(rows) {
    const bars = weekdayBars(rows, MON_2024_01_08);
    const days = fxDays(bars);
    assert.equal(days.n, rows.length, 'one FX day per bar');
    return buildDayFeatures(bars);
}

// Day k: [o, h, l, c]. True ranges (max(h, prev c) - min(l, prev c)):
//  k  1: 102 - 99.5 = 2.5      k  8: gap down, 102 - 98 = 4 (h - l is 2)
//  k  2: 102 - 100 = 2         k  9: 101 - 99 = 2
//  k  3: 103 - 100.5 = 2.5     k 10: 101.5 - 100 = 1.5
//  k  4: gap up, 105 - 102.5 = 2.5 (h - l is 1.5)
//  k  5: 105.5 - 103 = 2.5     k 11: 102.5 - 100.5 = 2
//  k  6: 104 - 102 = 2         k 12: 103 - 101 = 2
//  k  7: 103 - 101.5 = 1.5     k 13: 102 - 100.5 = 1.5
//                              k 14: 103.5 - 100.5 = 3
// Day 15 is wild (true range 20): it is day d itself and must not be used.
const ATR_ROWS = [
    [100, 101, 99, 100], [100, 102, 99.5, 101.5], [101.5, 102, 100, 100.5], [100.5, 103, 100.5, 102.5],
    [104, 105, 103.5, 104.5], [104.5, 105.5, 103, 103.5], [103.5, 104, 102, 102.5], [102.5, 103, 101.5, 102],
    [99, 100, 98, 99.5], [99.5, 101, 99, 100.5], [100.5, 101.5, 100, 101], [101, 102.5, 100.5, 102],
    [102, 103, 101, 101.5], [101.5, 102, 100.5, 101], [101, 103.5, 100.5, 103], [103, 110, 90, 95],
];

test('day features: atr14 is the mean true range of the 14 previous days, gaps included', () => {
    const df = features1(ATR_ROWS);
    // Days 1-14: 2.5 + 2 + 2.5 + 2.5 + 2.5 + 2 + 1.5 + 4 + 2 + 1.5 + 2 + 2 + 1.5 + 3 = 31.5;
    // 31.5 / 14 = 2.25 (high - low alone would give 28.5 / 14 = 2.0357).
    near(dayValue(df, 'atr14', 15), 2.25, 1e-12, 'atr14 of day 15');
    assert.ok(isNaNValue(dayValue(df, 'atr14', 13)), 'only 13 earlier days: NaN');
});

test('day features: trPrev is the true range of the previous day', () => {
    const df = features1(ATR_ROWS);
    near(dayValue(df, 'trPrev', 15), 3, 1e-12, 'trPrev of day 15 = true range of day 14');
    near(dayValue(df, 'trPrev', 9), 4, 1e-12, 'trPrev of day 9 = gap-down true range of day 8');
    assert.ok(isNaNValue(dayValue(df, 'trPrev', 0)), 'no previous day: NaN');
});

// Ranges (h - l): 4, 3.5, 3, 5, 2.5, 3, 4.5, 1.5, 2, 2.5. Every close lies inside the next day's
// range, so the true range equals the range on days 1-9 and either reading gives the same answer.
const NR7_ROWS = [
    [100, 102, 98, 100], // 0
    [100, 101.5, 98, 99], // 1
    [99, 100.5, 97.5, 100], // 2
    [100, 103, 98, 102], // 3
    [102, 103, 100.5, 101], // 4
    [101, 102.5, 99.5, 101.5], // 5
    [101.5, 104, 99.5, 101], // 6
    [101, 102, 100.5, 101.5], // 7: inside day 6 (102 < 104, 100.5 > 99.5), the narrowest of days 1-7
    [101.5, 103, 101, 102.5], // 8: not inside day 7 (103 > 102); 2 is not the narrowest of days 2-8
    [102.5, 104, 101.5, 103], // 9: day d itself
];

test('day features: nr7 = the previous day has the smallest range of the last 7 days', () => {
    const df = features1(NR7_ROWS);
    // d = 8: ranges of days 1-7 are 3.5, 3, 5, 2.5, 3, 4.5, 1.5 -> day 7 (1.5) is the smallest.
    assert.equal(dayValue(df, 'nr7', 8), 1, 'nr7 on day 8');
    // d = 9: days 2-8 are 3, 5, 2.5, 3, 4.5, 1.5, 2 -> day 8 (2) is not the smallest.
    assert.equal(dayValue(df, 'nr7', 9), 0, 'nr7 on day 9');
    assert.ok(isNaNValue(dayValue(df, 'nr7', 6)), 'fewer than 7 earlier days: NaN');
});

test('day features: insideDay = the previous day lies inside the day before it', () => {
    const df = features1(NR7_ROWS);
    assert.equal(dayValue(df, 'insideDay', 8), 1, 'day 7 inside day 6');
    assert.equal(dayValue(df, 'insideDay', 9), 0, 'day 8 not inside day 7');
    assert.ok(isNaNValue(dayValue(df, 'insideDay', 1)), 'only one earlier day: NaN');
});

test('day features: er10 = |net change| / sum of |daily changes| of the last 10 closes', () => {
    // Closes c0..c11 = 100, 100, 101, 100.5, 102, 101, 103, 102.5, 104, 103, 105, 90 (day 11 is d).
    // d = 11 uses c1..c10: net 105 - 100 = 5; changes 1 + 0.5 + 1.5 + 1 + 2 + 0.5 + 1.5 + 1 + 2 = 11;
    // er10 = 5 / 11 = 0.454545... c0 = c1, so reading "10" as ten changes (c0..c10) gives the same.
    const closes = [100, 100, 101, 100.5, 102, 101, 103, 102.5, 104, 103, 105, 90];
    const rows = closes.map((c, k) => {
        const o = k === 0 ? c : closes[k - 1];
        return [o, Math.max(o, c) + 0.5, Math.min(o, c) - 0.5, c];
    });
    const df = features1(rows);
    near(dayValue(df, 'er10', 11), 5 / 11, 1e-12, 'er10 of day 11');
    assert.ok(isNaNValue(dayValue(df, 'er10', 9)), 'fewer than 10 earlier closes: NaN');
});

test('day features: volPct = percentile rank of trPrev / closePrev among the 252 days before it', () => {
    // Close 100 every day and high/low 100 +- a, so the true range is 2a and trPrev / closePrev is
    // a / 50. Days 3-254 have a = 1.00, 1.01, ..., 3.51 (252 values); day 255 has a = 1.625; day 256
    // is d. 63 of the 252 values (a = 1.00 ... 1.62) are below 1.625: 63 / 252 = 0.25.
    // Whether the rank counts the day itself or uses <= moves it by 1 / 252 at most, which the
    // tolerance allows; days 0-2 (a = 5) are above it either way.
    const rows = [];
    for (let k = 0; k <= 256; k++) {
        let a;
        if (k <= 2) a = 5;
        else if (k <= 254) a = 1 + (k - 3) * 0.01;
        else if (k === 255) a = 1.625;
        else a = 20;
        rows.push([100, 100 + a, 100 - a, 100]);
    }
    const df = features1(rows);
    near(dayValue(df, 'volPct', 256), 0.25, 1.01 / 252, 'volPct of day 256');
    assert.ok(isNaNValue(dayValue(df, 'volPct', 200)), 'fewer than 252 earlier days: NaN');
});

test('day features: adx14 of a steady uptrend is 100 (Wilder, 0..100 scale)', () => {
    // Every day the high and the low rise by 1: +DM = 1, -DM = 0, so +DI > 0, -DI = 0, DX = 100 on
    // every day and any Wilder average of DX is 100.
    const rows = [];
    for (let k = 0; k < 40; k++) rows.push([100 + k, 101 + k, 99.5 + k, 100.5 + k]);
    const df = features1(rows);
    near(dayValue(df, 'adx14', 39), 100, 1e-9, 'adx14 of day 39');
    assert.ok(isNaNValue(dayValue(df, 'adx14', 10)), 'too little history: NaN');
});

test('day features: dow, isMonthStart, isMonthEnd and isNfpDay follow the New York date the day ends on', () => {
    // March 2026 starts on a Sunday: its first trading days are Mon 2 and Tue 3, its last Mon 30 and
    // Tue 31, its first Friday the 6th. February 2026 ends on Thu 26 / Fri 27; April 2026 starts on
    // Wed 1 / Thu 2 and its first Friday is the 3rd. The Sunday 1 March 22:00Z bar (17:00 EST)
    // belongs to the FX day of Monday 2 March.
    const ts = [utc(2026, 2, 27, 15), utc(2026, 3, 1, 22), utc(2026, 3, 2, 15)];
    for (let d = 3; d <= 31; d++) {
        const dow = new Date(utc(2026, 3, d)).getUTCDay();
        if (dow !== 0 && dow !== 6) ts.push(utc(2026, 3, d, 15));
    }
    ts.push(utc(2026, 4, 1, 15), utc(2026, 4, 2, 15), utc(2026, 4, 3, 15));
    const bars = makeBars(ts.map((t) => [t, 100, 101, 99, 100]));
    const days = fxDays(bars);
    const df = buildDayFeatures(bars);
    const row = (y, m, d) => {
        const k = Array.from(days.id).indexOf(dayId(y, m, d));
        assert.ok(k >= 0, `FX day ${y}-${m}-${d} present`);
        return k;
    };
    const flags = (y, m, d) => {
        const k = row(y, m, d);
        return ['dow', 'isMonthStart', 'isMonthEnd', 'isNfpDay'].map((f) => dayValue(df, f, k));
    };
    assert.equal(days.firstIdx[row(2026, 3, 2)], 1, 'the Sunday-evening bar opens Monday 2 March');
    //                                [dow, isMonthStart, isMonthEnd, isNfpDay]
    assert.deepEqual(flags(2026, 2, 27), [5, 0, 1, 0], 'Fri 27 Feb');
    assert.deepEqual(flags(2026, 3, 2), [1, 1, 0, 0], 'Mon 2 Mar');
    assert.deepEqual(flags(2026, 3, 3), [2, 1, 0, 0], 'Tue 3 Mar');
    assert.deepEqual(flags(2026, 3, 4), [3, 0, 0, 0], 'Wed 4 Mar');
    assert.deepEqual(flags(2026, 3, 6), [5, 0, 0, 1], 'Fri 6 Mar');
    assert.deepEqual(flags(2026, 3, 13), [5, 0, 0, 0], 'Fri 13 Mar');
    assert.deepEqual(flags(2026, 3, 27), [5, 0, 0, 0], 'Fri 27 Mar');
    assert.deepEqual(flags(2026, 3, 30), [1, 0, 1, 0], 'Mon 30 Mar');
    assert.deepEqual(flags(2026, 3, 31), [2, 0, 1, 0], 'Tue 31 Mar');
    assert.deepEqual(flags(2026, 4, 1), [3, 1, 0, 0], 'Wed 1 Apr');
    assert.deepEqual(flags(2026, 4, 2), [4, 1, 0, 0], 'Thu 2 Apr');
    assert.deepEqual(flags(2026, 4, 3), [5, 0, 0, 1], 'Fri 3 Apr');
});

// 300 weekdays from Monday 2 January 2023 (to Friday 23 February 2024), 4 bars per day.
function longHistory() {
    return randomWeekdays(11, utc(2023, 1, 2), 300);
}

test('day features: NaN (never 0) while the history is too short, numbers once it is long enough', () => {
    const bars = longHistory();
    const days = fxDays(bars);
    const df = buildDayFeatures(bars);
    assert.equal(days.n, 300);
    for (const f of DAY_FEATURES) {
        if (CALENDAR_FEATURES.includes(f)) continue;
        assert.ok(isNaNValue(dayValue(df, f, 0)), `${f} on the first day is NaN`);
    }
    // Last day index that cannot have a value under any reading of the windows.
    const lastNaN = {
        trPrev: 0, insideDay: 1, nr7: 6, er10: 9, atr14: 13, ret5: 13, adx14: 14, ret20: 20,
        rvRatio: 59, distSma200: 199, trendUp: 199, volPct: 251,
    };
    for (const [f, last] of Object.entries(lastNaN)) {
        for (let d = 0; d <= last; d++) assert.ok(isNaNValue(dayValue(df, f, d)), `${f} on day ${d} is NaN`);
    }
    for (const f of DAY_FEATURES) {
        const v = dayValue(df, f, 299);
        assert.ok(typeof v === 'number' && Number.isFinite(v), `${f} on day 299 is a number (${v})`);
    }
    for (const f of CALENDAR_FEATURES) {
        assert.ok(Number.isFinite(dayValue(df, f, 0)), `${f} needs no history`);
    }
    for (let d = 0; d < days.n; d++) {
        const v = dayValue(df, 'volPct', d);
        assert.ok(isNaNValue(v) || (v >= 0 && v <= 1), `volPct on day ${d} within 0..1`);
    }
});

function dayRow(df, d) {
    return DAY_FEATURES.map((f) => dayValue(df, f, d));
}

test('day features: no look-ahead - changing or cutting every bar after i leaves days up to its own unchanged', () => {
    const bars = longHistory();
    const days = fxDays(bars);
    const full = buildDayFeatures(bars);
    const at = (t) => Array.from(bars.ts).indexOf(t);
    // Around a month end (Tue 30 / Wed 31 January 2024, Thu 1 February), a mid-history day and
    // the last day; bars are at 01, 07, 13 and 19 UTC.
    const cuts = [
        at(utc(2023, 1, 31, 7)), at(utc(2024, 1, 30, 19)), at(utc(2024, 1, 31, 1)), at(utc(2024, 1, 31, 13)),
        at(utc(2024, 2, 1, 1)), at(utc(2023, 11, 15, 7)), bars.n - 2,
    ];
    for (const i of cuts) {
        assert.ok(i > 0, 'cut bar exists');
        const d = dayOfBar(days, i);
        const changed = buildDayFeatures(perturbAfter(bars, i, 1000 + i));
        const cut = truncateBars(bars, i + 1);
        const cutDays = fxDays(cut);
        assert.equal(cutDays.n, d + 1, 'the cut series ends inside day d');
        const short = buildDayFeatures(cut);
        for (let k = 0; k <= d; k++) {
            assert.deepEqual(dayRow(changed, k), dayRow(full, k), `day ${k} after changing bars > ${i}`);
            assert.deepEqual(dayRow(short, k), dayRow(full, k), `day ${k} after cutting bars > ${i}`);
        }
    }
});

test('atrAt: mean true range of the last n closed bars, gaps included, nothing after i', () => {
    const bars = seqBars(utc(2024, 1, 10, 14, 0), [
        [100, 101, 99.5, 100.5], // 0
        [100.5, 101.5, 100, 101], // 1: TR = 101.5 - 100 = 1.5
        [102, 103, 101.5, 102.5], // 2: gap up, TR = 103 - 101 = 2 (h - l is 1.5)
        [102.5, 103, 102, 102.25], // 3: TR = 103 - 102 = 1
        [99, 100, 98, 99.5], // 4: after i = 3
    ]);
    // (1.5 + 2 + 1) / 3 = 1.5
    near(atrAt(bars, 3, 3), 1.5, 1e-12, 'atrAt(3, 3)');
    assert.ok(isNaNValue(atrAt(bars, 1, 3)), 'two bars of history: NaN');
});

test('erAt: efficiency ratio of the last n closes', () => {
    // Closes 100, 100, 101, 100.5, 102, 95. At i = 4 with n = 4: closes 100, 101, 100.5, 102,
    // net 2, path 1 + 0.5 + 1.5 = 3, ratio 2 / 3 (c0 = c1, so n read as changes gives the same).
    const closes = [100, 100, 101, 100.5, 102, 95];
    const bars = seqBars(utc(2024, 1, 10, 14, 0), closes.map((c, k) => {
        const o = k === 0 ? c : closes[k - 1];
        return [o, Math.max(o, c) + 0.5, Math.min(o, c) - 0.5, c];
    }));
    near(erAt(bars, 4, 4), 2 / 3, 1e-12, 'erAt(4, 4)');
    assert.ok(isNaNValue(erAt(bars, 1, 4)), 'two closes of history: NaN');
});

// London, Wednesday 10 January 2024 (GMT = UTC), window [08:00, 10:00): the 09:55 bar is missing,
// the 07:55 and 10:00 bars carry spikes outside the window, the window low 90 is at 08:00 and its
// high 110 at 09:30. Then Thursday 07:00-07:30 and Friday 10:30-11:00 (no window bars).
function londonBars() {
    const rows = [];
    const add = (t, h = 101, l = 99) => rows.push([t, 100, h, l, 100]);
    for (let t = utc(2024, 1, 10, 7, 50); t <= utc(2024, 1, 10, 10, 30); t += 5 * 60000) {
        if (t === utc(2024, 1, 10, 9, 55)) continue;
        if (t === utc(2024, 1, 10, 7, 55)) add(t, 120, 99);
        else if (t === utc(2024, 1, 10, 8, 0)) add(t, 101, 90);
        else if (t === utc(2024, 1, 10, 9, 30)) add(t, 110, 99);
        else if (t === utc(2024, 1, 10, 10, 0)) add(t, 130, 80);
        else add(t);
    }
    for (let t = utc(2024, 1, 11, 7, 0); t <= utc(2024, 1, 11, 7, 30); t += 5 * 60000) add(t);
    for (let t = utc(2024, 1, 12, 10, 30); t <= utc(2024, 1, 12, 11, 0); t += 5 * 60000) add(t);
    return makeBars(rows);
}

test('rangeOf: completed window [from, to) gives its high, low and last bar, excluding both edges', () => {
    const bars = londonBars();
    const idx = (t) => Array.from(bars.ts).indexOf(t);
    const last = idx(utc(2024, 1, 10, 9, 50)); // the 09:55 bar is missing
    assert.equal(last, 24);
    const want = { high: 110, low: 90, idx: 24 };
    assert.deepEqual(rangeValue(rangeOf(bars, idx(utc(2024, 1, 10, 10, 0)), LON, 480, 600)), want, 'at 10:00');
    assert.deepEqual(rangeValue(rangeOf(bars, idx(utc(2024, 1, 10, 10, 30)), LON, 480, 600)), want, 'at 10:30');
});

test('rangeOf: null while the window is still open', () => {
    const bars = londonBars();
    const idx = (t) => Array.from(bars.ts).indexOf(t);
    assert.equal(rangeOf(bars, idx(utc(2024, 1, 10, 9, 0)), LON, 480, 600), null, 'at 09:00');
    // 09:50 is the last bar present, but it closes at 09:55: the window has not ended yet.
    assert.equal(rangeOf(bars, idx(utc(2024, 1, 10, 9, 50)), LON, 480, 600), null, 'at 09:50');
});

test('rangeOf: null when the window has no bars on the date of bar i', () => {
    // Friday 12 January has bars only from 10:30, so its 08:00-10:00 window is missing.
    const bars = londonBars();
    const i = Array.from(bars.ts).indexOf(utc(2024, 1, 12, 11, 0));
    assert.equal(rangeOf(bars, i, LON, 480, 600), null);
});

test('rangeOf (ambiguous): before the window opens, the most recent completed window is the previous date\'s', () => {
    // "the most recent COMPLETED window on or before the local date of bar i": on Thursday at 07:30
    // that is Wednesday's window.
    const bars = londonBars();
    const i = Array.from(bars.ts).indexOf(utc(2024, 1, 11, 7, 30));
    assert.deepEqual(rangeValue(rangeOf(bars, i, LON, 480, 600)), { high: 110, low: 90, idx: 24 });
});

test('rangeOf converts the window from local time: Tokyo 09:00-11:00 is 00:00-02:00 UTC', () => {
    const rows = [];
    for (let t = utc(2024, 1, 9, 23, 50); t <= utc(2024, 1, 10, 2, 30); t += 5 * 60000) {
        let h = 101;
        let l = 99;
        if (t === utc(2024, 1, 9, 23, 55)) h = 125; // 08:55 JST: before the window
        if (t === utc(2024, 1, 10, 0, 0)) l = 95; // 09:00 JST: first window bar
        if (t === utc(2024, 1, 10, 1, 55)) h = 108; // 10:55 JST: last window bar
        if (t === utc(2024, 1, 10, 2, 0)) { h = 140; l = 70; } // 11:00 JST: after the window
        rows.push([t, 100, h, l, 100]);
    }
    const bars = makeBars(rows);
    const idx = (t) => Array.from(bars.ts).indexOf(t);
    const want = { high: 108, low: 95, idx: idx(utc(2024, 1, 10, 1, 55)) };
    assert.equal(want.idx, 25);
    assert.deepEqual(rangeValue(rangeOf(bars, idx(utc(2024, 1, 10, 2, 30)), TYO, 540, 660)), want, '11:30 JST');
    assert.deepEqual(rangeValue(rangeOf(bars, idx(utc(2024, 1, 10, 2, 0)), TYO, 540, 660)), want, '11:00 JST');
    assert.equal(rangeOf(bars, idx(utc(2024, 1, 10, 0, 50)), TYO, 540, 660), null, '09:50 JST');
});

test('sessionOpenIdx: first bar at or after the local session time on the date of bar i', () => {
    // London 10 January 2024, bars 07:30-09:30 with 08:00 missing: index 0 = 07:30, 4 = 07:50,
    // 5 = 07:55, 6 = 08:05, 18 = 09:05.
    const rows = [];
    for (let t = utc(2024, 1, 10, 7, 30); t <= utc(2024, 1, 10, 9, 30); t += 5 * 60000) {
        if (t !== utc(2024, 1, 10, 8, 0)) rows.push([t, 100, 101, 99, 100]);
    }
    const bars = makeBars(rows);
    assert.equal(bars.ts[18], utc(2024, 1, 10, 9, 5));
    assert.equal(sessionOpenIdx(bars, 18, LON, 480), 6, '08:00 session opens on the 08:05 bar');
    assert.equal(sessionOpenIdx(bars, 18, LON, 470), 4, '07:50 session opens on the 07:50 bar');
    const early = sessionOpenIdx(bars, 3, LON, 480);
    assert.ok(!(typeof early === 'number' && early >= 0 && early <= 3), `before 08:00 no bar of the session exists (${early})`);
});

test('intraday helpers: NaN while the history is too short', () => {
    const bars = randomFxWeeks(5, utc(2024, 1, 7), 1);
    assert.ok(isNaNValue(atrAt(bars, 0, 14)), 'atrAt at bar 0');
    assert.ok(isNaNValue(atrAt(bars, 5, 14)), 'atrAt with 6 bars');
    assert.ok(isNaNValue(erAt(bars, 0, 10)), 'erAt at bar 0');
    assert.ok(isNaNValue(erAt(bars, 5, 10)), 'erAt with 6 bars');
    assert.ok(atrAt(bars, 100, 14) > 0, 'atrAt with enough bars');
    const er = erAt(bars, 100, 10);
    assert.ok(er >= 0 && er <= 1, 'erAt within 0..1');
});

test('intraday helpers: no look-ahead - the value at i ignores every bar after i', () => {
    // One FX week from Sunday 7 January 2024 22:00Z: index 0 = Sun 22:00Z, 408 = Tue 08:00Z
    // (London open), 431 = Tue 09:55Z, 432 = Tue 10:00Z, 486 = Tue 14:30Z (09:30 EST).
    const bars = randomFxWeeks(3, utc(2024, 1, 7), 1);
    assert.equal(bars.ts[408], utc(2024, 1, 9, 8, 0));
    const values = (b, i) => ({
        atr: atrAt(b, i, 14),
        er: erAt(b, i, 10),
        lon: rangeOf(b, i, LON, 480, 600),
        tyo: rangeOf(b, i, TYO, 540, 900),
        ny: rangeOf(b, i, NY, 570, 660),
        openLon: sessionOpenIdx(b, i, LON, 480),
        openNy: sessionOpenIdx(b, i, NY, 570),
    });
    for (const i of [300, 383, 384, 407, 408, 420, 430, 431, 432, 450, 486, 500, 503, 504, 700, 1000]) {
        const want = values(bars, i);
        assert.deepEqual(values(perturbAfter(bars, i, 500 + i), i), want, `changed after ${i}`);
        assert.deepEqual(values(truncateBars(bars, i + 1), i), want, `cut after ${i}`);
    }
    // The window results are real ranges somewhere in the sample, not null everywhere.
    assert.ok(rangeValue(rangeOf(bars, 450, LON, 480, 600)).high > 0, 'London range at 11:30Z');
});
