'use strict';
// Regime features that use only bars closed at or before the decision. Day features of FX day d
// come from days strictly before d, so they are known at the first bar of d. Anything without
// enough history is NaN, never 0, so a missing value can never pass for a real one.

const time = require('./time');
const { fxDays, barCount } = require('./data');

const { MIN_MS, DAY_MS } = time;
const BAR_MS = 5 * MIN_MS;

function nanArray(n) {
    return new Float64Array(n).fill(NaN);
}

/** Mean of a[from..to] inclusive; NaN if the range starts before 0 or holds a NaN. */
function meanOf(a, from, to) {
    if (from < 0) return NaN;
    let s = 0;
    for (let k = from; k <= to; k++) s += a[k];
    return s / (to - from + 1);
}

// Trading-day calendar for the month flags: Monday to Friday without 1 January and 25 December
// (the FX market is shut), or every day while the instrument trades at weekends. A calendar
// rather than the data, because "the last two days of the month" must be known before they come.
function isTradingDay(dayNum, sevenDay) {
    if (sevenDay) return true;
    const dow = time.dowOfDay(dayNum);
    if (dow === 0 || dow === 6) return false;
    const c = time.civil(dayNum);
    return !((c.m === 1 && c.d === 1) || (c.m === 12 && c.d === 25));
}

/**
 * Per FX day d (rows of fxDays): { n, id, dow, atr14, trPrev, volPct, rvRatio, nr7, insideDay,
 * er10, adx14, distSma200, trendUp, ret5, ret20, isMonthStart, isMonthEnd, isNfpDay }.
 * Flags are 1 / 0 (NaN while history is short). `days` may be passed to reuse fxDays(bars).
 */
function buildDayFeatures(bars, daysIn) {
    const days = daysIn || fxDays(bars);
    const D = days.n;
    const { h, l, c } = days;

    // true range needs the previous close: the first day has none
    const tr = nanArray(D);
    for (let k = 1; k < D; k++) tr[k] = Math.max(h[k], c[k - 1]) - Math.min(l[k], c[k - 1]);
    const relTr = nanArray(D);
    for (let k = 1; k < D; k++) relTr[k] = tr[k] / c[k];

    // Wilder ADX(14) through day k (uses days 0..k); the first value is at k = 27
    const N = 14;
    const adx = nanArray(D);
    {
        let sTr = 0, sP = 0, sM = 0, dxSum = 0, prev = NaN;
        for (let k = 1; k < D; k++) {
            const up = h[k] - h[k - 1];
            const dn = l[k - 1] - l[k];
            const pdm = up > dn && up > 0 ? up : 0;
            const mdm = dn > up && dn > 0 ? dn : 0;
            if (k <= N) {
                sTr += tr[k]; sP += pdm; sM += mdm;
                if (k < N) continue;
            } else {
                sTr = sTr - sTr / N + tr[k];
                sP = sP - sP / N + pdm;
                sM = sM - sM / N + mdm;
            }
            const pdi = sTr > 0 ? (100 * sP) / sTr : 0;
            const mdi = sTr > 0 ? (100 * sM) / sTr : 0;
            const dx = pdi + mdi > 0 ? (100 * Math.abs(pdi - mdi)) / (pdi + mdi) : 0;
            if (k < 2 * N - 1) {
                dxSum += dx;
            } else if (k === 2 * N - 1) {
                dxSum += dx;
                prev = dxSum / N;
                adx[k] = prev;
            } else {
                prev = (prev * (N - 1) + dx) / N;
                adx[k] = prev;
            }
        }
    }

    // Does the instrument trade at weekends, as known before day d? Crypto on this feed only does
    // since April 2024, and FX or Brent show a stray weekend row now and then (bars before 17:00
    // New York when the broker opens early), so: at least 6 weekend rows in the 28 days before d
    // (a weekend-trading instrument has 8).
    const sevenDayAt = new Uint8Array(D);
    {
        let lo = 0, weekendRows = 0;
        for (let d = 0; d < D; d++) {
            while (lo < d && days.id[lo] < days.id[d] - 28) {
                if (days.dow[lo] === 0 || days.dow[lo] === 6) weekendRows--;
                lo++;
            }
            sevenDayAt[d] = weekendRows >= 6 ? 1 : 0;
            if (days.dow[d] === 0 || days.dow[d] === 6) weekendRows++;
        }
    }

    const out = {
        n: D, id: days.id, dow: days.dow,
        atr14: nanArray(D), trPrev: nanArray(D), volPct: nanArray(D), rvRatio: nanArray(D),
        nr7: nanArray(D), insideDay: nanArray(D), er10: nanArray(D), adx14: nanArray(D),
        distSma200: nanArray(D), trendUp: nanArray(D), ret5: nanArray(D), ret20: nanArray(D),
        isMonthStart: new Float64Array(D), isMonthEnd: new Float64Array(D), isNfpDay: new Float64Array(D),
    };

    for (let d = 0; d < D; d++) {
        const p = d - 1; // the previous completed day
        const atr = meanOf(tr, d - 14, p);
        out.atr14[d] = atr;
        if (p >= 0) out.trPrev[d] = tr[p];

        // percentile rank (mid-rank for ties) of the previous day's TR / close among the 252 before it
        if (p - 252 >= 1) {
            const x = relTr[p];
            let below = 0, equal = 0;
            for (let k = p - 252; k < p; k++) {
                if (relTr[k] < x) below++;
                else if (relTr[k] === x) equal++;
            }
            out.volPct[d] = (below + 0.5 * equal) / 252;
        }

        const m5 = meanOf(tr, d - 5, p), m60 = meanOf(tr, d - 60, p);
        if (m60 > 0) out.rvRatio[d] = m5 / m60;

        if (d >= 7) {
            const r = h[p] - l[p];
            let smallest = true;
            for (let k = d - 7; k < p; k++) if (h[k] - l[k] < r) { smallest = false; break; }
            out.nr7[d] = smallest ? 1 : 0;
        }
        if (d >= 2) out.insideDay[d] = h[p] <= h[p - 1] && l[p] >= l[p - 1] ? 1 : 0;

        // Kaufman efficiency of the last 10 closes (9 changes)
        if (d >= 10) {
            let path = 0;
            for (let k = d - 9; k <= p; k++) path += Math.abs(c[k] - c[k - 1]);
            if (path > 0) out.er10[d] = Math.abs(c[p] - c[d - 10]) / path;
        }

        if (p >= 0) out.adx14[d] = adx[p];

        if (d >= 200) {
            const sma200 = meanOf(c, d - 200, p);
            const sma50 = meanOf(c, d - 50, p);
            if (atr > 0) out.distSma200[d] = (c[p] - sma200) / atr;
            out.trendUp[d] = sma50 > sma200 ? 1 : 0;
        }
        if (atr > 0) {
            if (d >= 6) out.ret5[d] = (c[p] - c[d - 6]) / atr;
            if (d >= 21) out.ret20[d] = (c[p] - c[d - 21]) / atr;
        }

        // calendar flags by the New York date on which the FX day ends
        const id = days.id[d];
        const sevenDay = sevenDayAt[d] === 1;
        const cd = time.civil(id);
        const first = id - (cd.d - 1);
        let before = 0;
        for (let k = first; k < id; k++) if (isTradingDay(k, sevenDay)) before++;
        out.isMonthStart[d] = before < 2 ? 1 : 0;
        let after = 0;
        for (let k = id + 1; k < id + 32; k++) {
            if (time.civil(k).m !== cd.m) break;
            if (isTradingDay(k, sevenDay)) after++;
        }
        out.isMonthEnd[d] = after < 2 ? 1 : 0;
        out.isNfpDay[d] = time.dowOfDay(id) === 5 && cd.d <= 7 ? 1 : 0;
    }
    return out;
}

// ---------------------------------------------------------------------------------------------
// Intraday helpers. Each returns what is known when bar i has closed.

/** Mean true range of bars i-n+1..i (each needs the close before it); NaN without the history. */
function atrAt(bars, i, n) {
    if (!(n >= 1) || i - n + 1 < 1 || i >= barCount(bars)) return NaN;
    const { h, l, c } = bars;
    let s = 0;
    for (let k = i - n + 1; k <= i; k++) {
        const pc = c[k - 1];
        s += (h[k] > pc ? h[k] : pc) - (l[k] < pc ? l[k] : pc);
    }
    return s / n;
}

/** Efficiency ratio of the closes of bars i-n+1..i: |net change| / sum of |bar changes|. */
function erAt(bars, i, n) {
    if (!(n >= 2) || i - n + 1 < 0 || i >= barCount(bars)) return NaN;
    const c = bars.c;
    let path = 0;
    for (let k = i - n + 2; k <= i; k++) path += Math.abs(c[k] - c[k - 1]);
    return path > 0 ? Math.abs(c[i] - c[i - n + 1]) / path : NaN;
}

// Window tables are built once per (bars, zone, window) in one pass over the bars, so a strategy
// can ask at every bar for the price of one array lookup.
const tables = new WeakMap();

function tableFor(bars, key, build) {
    let m = tables.get(bars);
    if (m === undefined) { m = new Map(); tables.set(bars, m); }
    let t = m.get(key);
    if (t === undefined) { t = build(); m.set(key, t); }
    return t;
}

function localSpan(bars, zone) {
    const n = barCount(bars);
    const first = time.localDay(zone, bars.ts[0]) - 1;
    const last = time.localDay(zone, bars.ts[n - 1]) + 2;
    return { first, len: last - first + 1 };
}

function buildRangeTable(bars, zone, fromMin, toMin) {
    const n = barCount(bars);
    const { ts, h, l } = bars;
    const wrap = fromMin >= toMin; // the window crosses local midnight and is named by its end date
    const { first, len } = localSpan(bars, zone);
    const hi = new Float64Array(len).fill(-Infinity);
    const lo = new Float64Array(len).fill(Infinity);
    const lastIdx = new Int32Array(len).fill(-1);
    const off = time.offsetFn(zone);
    for (let k = 0; k < n; k++) {
        const lt = ts[k] + off(ts[k]) * MIN_MS;
        const dn = Math.floor(lt / DAY_MS);
        const mn = (lt - dn * DAY_MS) / MIN_MS;
        let w;
        if (!wrap) {
            if (mn < fromMin || mn >= toMin) continue;
            w = dn;
        } else if (mn >= fromMin) w = dn + 1;
        else if (mn < toMin) w = dn;
        else continue;
        const q = w - first;
        if (h[k] > hi[q]) hi[q] = h[k];
        if (l[k] < lo[q]) lo[q] = l[k];
        lastIdx[q] = k;
    }
    return { first, len, wrap, hi, lo, lastIdx, off };
}

/**
 * High, low and index of the last bar of the most recent COMPLETED local-time window
 * [fromMin, toMin) on or before the local date of bar i: { high, low, lastIdx }. null while that
 * window is still open, or when the window that last completed has no bars. A window with
 * fromMin >= toMin crosses midnight. "Completed" is judged on the clock at the close of bar i.
 */
function rangeOf(bars, i, zone, fromMin, toMin) {
    const t = tableFor(bars, `r|${zone}|${fromMin}|${toMin}`, () => buildRangeTable(bars, zone, fromMin, toMin));
    const tc = bars.ts[i] + (bars.barMs > 0 ? bars.barMs : BAR_MS);
    const lt = tc + t.off(tc) * MIN_MS;
    const dn = Math.floor(lt / DAY_MS);
    const mn = (lt - dn * DAY_MS) / MIN_MS;
    let w;
    if (!t.wrap) {
        if (mn >= toMin) w = dn;
        else if (mn <= fromMin) w = dn - 1;
        else return null;
    } else if (mn >= toMin && mn <= fromMin) w = dn;
    else return null;
    const q = w - t.first;
    if (q < 0 || q >= t.len) return null;
    const li = t.lastIdx[q];
    if (li < 0 || li > i) return null;
    return { high: t.hi[q], low: t.lo[q], lastIdx: li };
}

function buildOpenTable(bars, zone, min) {
    const n = barCount(bars);
    const ts = bars.ts;
    const { first, len } = localSpan(bars, zone);
    const openIdx = new Int32Array(len).fill(-1);
    const off = time.offsetFn(zone);
    for (let k = 0; k < n; k++) {
        const lt = ts[k] + off(ts[k]) * MIN_MS;
        const dn = Math.floor(lt / DAY_MS);
        if ((lt - dn * DAY_MS) / MIN_MS >= min && openIdx[dn - first] < 0) openIdx[dn - first] = k;
    }
    return { first, len, openIdx, off };
}

/**
 * Index of the first bar at or after local minute `min` on the local date of bar i, if that bar
 * is at or before i; NaN while the session has not opened yet that day.
 */
function sessionOpenIdx(bars, i, zone, min) {
    const t = tableFor(bars, `o|${zone}|${min}`, () => buildOpenTable(bars, zone, min));
    const ti = bars.ts[i];
    const lt = ti + t.off(ti) * MIN_MS;
    const dn = Math.floor(lt / DAY_MS);
    const q = dn - t.first;
    if (q < 0 || q >= t.len) return NaN;
    const j = t.openIdx[q];
    return j >= 0 && j <= i ? j : NaN;
}

module.exports = { buildDayFeatures, atrAt, erAt, rangeOf, sessionOpenIdx, isTradingDay };
