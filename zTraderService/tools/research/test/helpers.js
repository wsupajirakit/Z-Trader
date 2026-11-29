'use strict';
// Builders shared by the research-harness tests. Nothing from lib/ is required at load time, so
// this file (and lookahead.js, which uses it) can be loaded before the implementation exists and
// a missing module is reported by the test that needs it, not by every file.

const assert = require('node:assert/strict');

const MIN = 60 * 1000;
const HOUR = 60 * MIN;
const DAY = 24 * HOUR;

// Calendar month 1-12 so a test reads like the date it means.
function utc(y, m, d, hh = 0, mm = 0, ss = 0, ms = 0) {
    return Date.UTC(y, m - 1, d, hh, mm, ss, ms);
}

// Count of days since 1970-01-01 of a calendar date: the unit of fxDay() ids.
function dayId(y, m, d) {
    return Date.UTC(y, m - 1, d) / DAY;
}

// The { n, ts, o, h, l, c, v } object loadBars() returns, from rows [ts, o, h, l, c, v?].
function makeBars(rows) {
    const n = rows.length;
    const bars = {
        n,
        ts: new Float64Array(n),
        o: new Float64Array(n),
        h: new Float64Array(n),
        l: new Float64Array(n),
        c: new Float64Array(n),
        v: new Float64Array(n),
    };
    for (let k = 0; k < n; k++) {
        const [ts, o, h, l, c, v = 1] = rows[k];
        // A hand-typed bar whose high is under its open or close would let a wrong simulator pass,
        // so a malformed row stops the test instead of silently proving nothing.
        if (!(h >= o && h >= c && l <= o && l <= c)) {
            throw new Error(`malformed bar ${k}: [${rows[k].join(', ')}]`);
        }
        if (k > 0 && !(ts > rows[k - 1][0])) throw new Error(`bar ${k} is not after bar ${k - 1}`);
        bars.ts[k] = ts;
        bars.o[k] = o;
        bars.h[k] = h;
        bars.l[k] = l;
        bars.c[k] = c;
        bars.v[k] = v;
    }
    return bars;
}

// Consecutive bars every stepMin minutes from start; rows are [o, h, l, c, v?].
function seqBars(start, ohlc, stepMin = 5) {
    return makeBars(ohlc.map((r, k) => [start + k * stepMin * MIN, ...r]));
}

// One 5-minute bar per weekday at hourUtc, so every bar is its own FX day (15:00 UTC is 10:00 or
// 11:00 New York, well inside the FX day of the same date). Rows are [o, h, l, c].
function weekdayBars(rows, firstDay, hourUtc = 15) {
    const out = [];
    let day = firstDay;
    for (const r of rows) {
        while (new Date(day).getUTCDay() === 0 || new Date(day).getUTCDay() === 6) day += DAY;
        out.push([day + hourUtc * HOUR, ...r]);
        day += DAY;
    }
    return makeBars(out);
}

// Floating-point comparison for prices built from spreads such as 0.15 or 0.00002.
function near(actual, expected, tol = 1e-9, what = 'value') {
    if (typeof actual !== 'number' || !(Math.abs(actual - expected) <= tol)) {
        throw new assert.AssertionError({
            message: `${what}: expected ${expected} (± ${tol}), got ${actual}`,
            actual,
            expected,
            operator: 'near',
        });
    }
}

const INDEX_KEYS = new Set(['i', 'fillI', 'exitI', 'dir', 'nights']);

// Checks the listed fields of a simulated trade: indices exactly, prices and R within 1e-9.
function expectTrade(t, want) {
    assert.ok(t, 'a trade is returned');
    for (const [k, v] of Object.entries(want)) {
        if (typeof v === 'number' && !INDEX_KEYS.has(k)) near(t[k], v, 1e-9, k);
        else assert.equal(t[k], v, k);
    }
}

// Full exit specification with the neutral defaults, so each test states only what it exercises.
function exitSpec(over = {}) {
    return Object.assign({ sl: 1, tp: null, timeBars: null, be: null, trail: null }, over);
}

// The shape of the cost object is the implementation's business; the spread is only reachable
// through costFor(spreadMult). Scaling the seed spread to a round number keeps the hand arithmetic
// of the simulator tests valid when the seed table is refined later.
function costWithSpread(symbol, spread, opts = {}) {
    const { COSTS, costFor } = require('../lib/costs');
    return costFor(symbol, Object.assign({}, opts, { spreadMult: spread / COSTS[symbol].spread }));
}

// Seeded PRNG for reproducible random series in the property tests.
function mulberry32(seed) {
    let a = seed >>> 0;
    return function next() {
        a = (a + 0x6D2B79F5) >>> 0;
        let t = a;
        t = Math.imul(t ^ (t >>> 15), t | 1);
        t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
        return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
}

function randomBar(rng, prevClose, vol) {
    const o = prevClose + (rng() - 0.5) * vol * 0.4;
    const c = o + (rng() - 0.5) * vol;
    const h = Math.max(o, c) + rng() * vol * 0.6;
    const l = Math.min(o, c) - rng() * vol * 0.6;
    return [o, h, l, c, 1 + Math.floor(rng() * 100)];
}

// Continuous 5-minute bars of the winter FX week (Sunday 22:00 UTC to Friday 21:55 UTC).
function randomFxWeeks(seed, firstSunday, weeks, vol = 0.06) {
    const rng = mulberry32(seed);
    const rows = [];
    let p = 100;
    for (let w = 0; w < weeks; w++) {
        const open = firstSunday + w * 7 * DAY + 22 * HOUR;
        const close = open + 5 * DAY;
        for (let t = open; t < close; t += 5 * MIN) {
            const r = randomBar(rng, p, vol);
            rows.push([t, ...r]);
            p = r[3];
        }
    }
    return makeBars(rows);
}

// A few bars per weekday at fixed UTC hours: a long daily history at a small cost in rows.
function randomWeekdays(seed, firstDay, nDays, hoursUtc = [1, 7, 13, 19], vol = 0.6) {
    const rng = mulberry32(seed);
    const rows = [];
    let p = 100;
    let day = firstDay;
    for (let k = 0; k < nDays; k++) {
        while (new Date(day).getUTCDay() === 0 || new Date(day).getUTCDay() === 6) day += DAY;
        for (const hh of hoursUtc) {
            const r = randomBar(rng, p, vol);
            rows.push([day + hh * HOUR, ...r]);
            p = r[3];
        }
        day += DAY;
    }
    return makeBars(rows);
}

// The first `count` bars as an independent copy: what the data looked like before bar `count`.
function truncateBars(bars, count) {
    const out = { n: count };
    for (const k of ['ts', 'o', 'h', 'l', 'c', 'v']) out[k] = bars[k].slice(0, count);
    return out;
}

// Same timestamps, but every bar after index i replaced by unrelated prices: anything computed
// at i that changes has looked into the future.
function perturbAfter(bars, i, seed = 99) {
    const rng = mulberry32(seed);
    const out = { n: bars.n };
    for (const k of ['ts', 'o', 'h', 'l', 'c', 'v']) out[k] = bars[k].slice();
    let p = 40 + rng() * 120;
    for (let j = i + 1; j < bars.n; j++) {
        const [o, h, l, c, v] = randomBar(rng, p, 3);
        out.o[j] = o;
        out.h[j] = h;
        out.l[j] = l;
        out.c[j] = c;
        out.v[j] = v;
        p = c;
    }
    return out;
}

// Row of fxDays() that holds bar i.
function dayOfBar(days, i) {
    for (let d = 0; d < days.n; d++) if (days.firstIdx[d] <= i && i <= days.lastIdx[d]) return d;
    throw new Error(`bar ${i} is in no FX day`);
}

const DAY_FEATURES = [
    'atr14', 'trPrev', 'volPct', 'rvRatio', 'nr7', 'insideDay', 'er10', 'adx14', 'distSma200',
    'trendUp', 'ret5', 'ret20', 'dow', 'isMonthStart', 'isMonthEnd', 'isNfpDay',
];
const CALENDAR_FEATURES = ['dow', 'isMonthStart', 'isMonthEnd', 'isNfpDay'];

// buildDayFeatures() is specified as "per FX day d" without fixing the container: accept a struct
// of arrays (f.atr14[d]) or an array of rows (f[d].atr14), indexed like the rows of fxDays(bars).
// Flags may be booleans or 0/1; both are read as 0/1.
function dayValue(df, name, d) {
    let v;
    if (df && df[name] != null && typeof df[name] === 'object' && typeof df[name].length === 'number') {
        v = df[name][d];
    } else if (Array.isArray(df) && df[d] && typeof df[d] === 'object') {
        v = df[d][name];
    } else if (df && Array.isArray(df.rows) && df.rows[d]) {
        v = df.rows[d][name];
    }
    if (v === undefined) throw new Error(`buildDayFeatures(): no "${name}" for day ${d}`);
    if (typeof v === 'boolean') return v ? 1 : 0;
    return v;
}

// rangeOf() returns "high, low and the index of the last bar"; the field names are not specified.
function rangeValue(r) {
    if (r === null || r === undefined) return null;
    if (Array.isArray(r)) return { high: r[0], low: r[1], idx: r[2] };
    const pick = (names) => {
        for (const k of names) if (r[k] !== undefined) return r[k];
        throw new Error(`rangeOf() result has none of ${names.join('/')}: ${JSON.stringify(r)}`);
    };
    return {
        high: pick(['high', 'h', 'hi']),
        low: pick(['low', 'l', 'lo']),
        idx: pick(['idx', 'lastIdx', 'last', 'lastI', 'i', 'index', 'end', 'endIdx']),
    };
}

module.exports = {
    MIN,
    HOUR,
    DAY,
    utc,
    dayId,
    makeBars,
    seqBars,
    weekdayBars,
    near,
    expectTrade,
    exitSpec,
    costWithSpread,
    mulberry32,
    randomFxWeeks,
    randomWeekdays,
    truncateBars,
    perturbAfter,
    dayOfBar,
    DAY_FEATURES,
    CALENDAR_FEATURES,
    dayValue,
    rangeValue,
};
