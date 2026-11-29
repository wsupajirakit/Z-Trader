'use strict';
// Statistics for scoring entry rules. Results are in R. The bootstrap resamples whole days so
// that trades on correlated instruments on the same day are not counted as independent.

const VALIDATION_START = Date.UTC(2023, 0, 1);
const TEST_START = Date.UTC(2025, 0, 1);

function rOf(t) {
    return typeof t === 'number' ? t : t.r;
}

/**
 * summarize(trades, { weeks }) -> { n, fills, wins, winRate, meanR, sdR, t, sumR, pf, maxDD,
 * perWeek, avgWin, avgLoss, expired }. Expired orders are counted apart and do not enter n;
 * nulls are ignored. maxDD is the largest fall of cumulative R from its running peak (starting
 * at 0), in the order given, as a positive number. perWeek = trades per week.
 */
function summarize(trades, opts) {
    const weeks = opts && opts.weeks;
    const rs = [];
    let wins = 0, expired = 0, sum = 0, winSum = 0, lossSum = 0, losses = 0;
    let cum = 0, peak = 0, maxDD = 0;
    for (const t of trades || []) {
        if (t === null || t === undefined) continue;
        if (typeof t === 'object' && t.outcome === 'expired') { expired++; continue; }
        const r = rOf(t);
        if (!Number.isFinite(r)) continue;
        rs.push(r);
        sum += r;
        if (r > 0) { wins++; winSum += r; } else { losses++; lossSum += r; }
        cum += r;
        if (cum > peak) peak = cum;
        if (peak - cum > maxDD) maxDD = peak - cum;
    }
    const n = rs.length;
    const meanR = n > 0 ? sum / n : NaN;
    let sdR = NaN;
    if (n > 1) {
        let ss = 0;
        for (let k = 0; k < n; k++) ss += (rs[k] - meanR) * (rs[k] - meanR);
        sdR = Math.sqrt(ss / (n - 1));
    }
    const tStat = sdR > 0 ? meanR / (sdR / Math.sqrt(n)) : NaN;
    let pf = NaN;
    if (lossSum < 0) pf = winSum / -lossSum;
    else if (winSum > 0) pf = Infinity;
    return {
        n,
        fills: n,
        wins,
        winRate: n > 0 ? wins / n : NaN,
        meanR,
        sdR,
        t: tStat,
        sumR: sum,
        pf,
        maxDD,
        perWeek: weeks > 0 ? n / weeks : NaN,
        avgWin: wins > 0 ? winSum / wins : NaN,
        avgLoss: losses > 0 ? lossSum / losses : NaN,
        expired,
    };
}

/** Wilson score interval [lo, hi] for a win rate; [0, 1] when n = 0. */
function wilson(wins, n, z = 1.96) {
    if (!(n > 0)) return [0, 1];
    const p = wins / n;
    const z2 = z * z;
    const den = 1 + z2 / n;
    const centre = (p + z2 / (2 * n)) / den;
    const half = (z * Math.sqrt((p * (1 - p)) / n + z2 / (4 * n * n))) / den;
    return [Math.max(0, centre - half), Math.min(1, centre + half)];
}

/** Seeded PRNG (mulberry32): uniform in [0, 1). */
function mulberry32(seed) {
    let a = seed >>> 0;
    return function next() {
        a = (a + 0x6d2b79f5) | 0;
        let t = Math.imul(a ^ (a >>> 15), 1 | a);
        t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
        return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
}

function quantileSorted(s, q) {
    const pos = q * (s.length - 1);
    const lo = Math.floor(pos);
    const hi = Math.ceil(pos);
    return s[lo] + (s[hi] - s[lo]) * (pos - lo);
}

/**
 * Day-block bootstrap of the mean daily R (dailyR = R summed per day, zeros for days without a
 * trade): { mean, lo, hi, p }, with [lo, hi] the 95% percentile interval and p the one-sided
 * p-value of mean <= 0, counted as (#{boot mean <= 0} + 1) / (B + 1) so that it is never 0.
 */
function dayBlockBootstrap(dailyR, opts) {
    const B = opts && opts.B !== undefined ? opts.B : 2000;
    const seed = opts && opts.seed !== undefined ? opts.seed : 1;
    const n = dailyR ? dailyR.length : 0;
    if (n === 0 || !(B >= 1)) return { mean: NaN, lo: NaN, hi: NaN, p: NaN };
    const x = Float64Array.from(dailyR);
    let sum = 0;
    for (let k = 0; k < n; k++) sum += x[k];
    const mean = sum / n;
    const rand = mulberry32(seed);
    const means = new Float64Array(B);
    let atOrBelow = 0;
    for (let b = 0; b < B; b++) {
        let s = 0;
        for (let k = 0; k < n; k++) s += x[Math.floor(rand() * n)];
        const m = s / n;
        means[b] = m;
        if (m <= 0) atOrBelow++;
    }
    means.sort();
    return { mean, lo: quantileSorted(means, 0.025), hi: quantileSorted(means, 0.975), p: (atOrBelow + 1) / (B + 1) };
}

/**
 * Benjamini-Hochberg at level q: true where the hypothesis is rejected (a discovery). A p-value
 * that is not a number counts as a test that failed (p = 1), so it still raises the bar.
 */
function bhFdr(pValues, q = 0.1) {
    const m = pValues.length;
    const p = Array.from(pValues, (v) => (Number.isFinite(v) ? v : 1));
    const order = p.map((_, k) => k).sort((a, b) => p[a] - p[b] || a - b);
    let kMax = -1;
    for (let r = 0; r < m; r++) if (p[order[r]] <= ((r + 1) / m) * q) kMax = r;
    const out = new Array(m).fill(false);
    for (let r = 0; r <= kMax; r++) out[order[r]] = true;
    return out;
}

/** 'train' (to 2022-12-31) | 'validation' (2023-01-01 .. 2024-12-31) | 'test' (2025-01-01 on), UTC. */
function splitOf(tsMs) {
    if (tsMs >= TEST_START) return 'test';
    if (tsMs >= VALIDATION_START) return 'validation';
    return 'train';
}

module.exports = { summarize, wilson, mulberry32, dayBlockBootstrap, bhFdr, splitOf, VALIDATION_START, TEST_START };
