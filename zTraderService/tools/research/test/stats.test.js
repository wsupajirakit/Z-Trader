'use strict';
// lib/stats.js: trade summaries, the Wilson interval, Benjamini-Hochberg, the seeded day-block
// bootstrap and the train / validation / test split.

const test = require('node:test');
const assert = require('node:assert/strict');
const { utc, near, mulberry32 } = require('./helpers');
const { summarize, wilson, dayBlockBootstrap, bhFdr, splitOf } = require('../lib/stats');

function trades(rs) {
    return rs.map((r) => (r === 'x' ? { outcome: 'expired', r: 0 } : { outcome: r > 0 ? 'tp' : 'sl', r }));
}

test('summarize: counts, mean, sample sd, t, profit factor, drawdown and averages by hand', () => {
    // R sequence 3, -1, 2, -1, -0.5, 3.5 with two expired orders in between ('x').
    const s = summarize(trades([3, -1, 'x', 2, -1, 'x', -0.5, 3.5]), { weeks: 3 });
    assert.equal(s.n, 6, 'expired orders are not trades');
    assert.equal(s.expired, 2);
    assert.equal(s.wins, 3, '3, 2 and 3.5');
    near(s.winRate, 0.5, 1e-12, 'winRate = 3 / 6');
    near(s.sumR, 6, 1e-12, 'sumR = 3 - 1 + 2 - 1 - 0.5 + 3.5');
    near(s.meanR, 1, 1e-12, 'meanR = 6 / 6');
    // Squared deviations from 1: 4 + 4 + 1 + 4 + 2.25 + 6.25 = 21.5; sample variance 21.5 / 5 = 4.3;
    // sd = 2.073644135 (the population sd 1.892969 would flatter t).
    near(s.sdR, 2.073644135332772, 1e-9, 'sdR');
    // t = 1 / (2.073644135 / sqrt 6) = 1.181248846
    near(s.t, 1.1812488464372366, 1e-9, 't');
    // pf = (3 + 2 + 3.5) / (1 + 1 + 0.5) = 8.5 / 2.5 = 3.4
    near(s.pf, 3.4, 1e-12, 'pf');
    // Equity 3, 2, 4, 3, 2.5, 6: the deepest fall is 4 -> 2.5 = 1.5 R (sign not specified).
    near(Math.abs(s.maxDD), 1.5, 1e-12, '|maxDD|');
    // 6 trades / 3 weeks = 2 (sumR / weeks is also 2 here, so either reading of perWeek passes).
    near(s.perWeek, 2, 1e-12, 'perWeek');
    near(s.avgWin, 8.5 / 3, 1e-12, 'avgWin = 8.5 / 3');
    near(Math.abs(s.avgLoss), 2.5 / 3, 1e-12, '|avgLoss| = 2.5 / 3');
    // "fills" is not defined beyond its name: a count of filled trades or the fill rate 6 / 8.
    assert.ok(s.fills === 6 || Math.abs(s.fills - 0.75) < 1e-12, `fills = ${s.fills}`);
});

test('summarize: a win is r > 0, so a zero-R trade is not a win', () => {
    const s = summarize(trades([0, 1, -1]), { weeks: 1 });
    assert.equal(s.n, 3);
    assert.equal(s.wins, 1);
    near(s.winRate, 1 / 3, 1e-12, 'winRate');
    near(s.pf, 1, 1e-12, 'pf = 1 / 1');
});

test('summarize (ambiguous start): maxDD counts a fall from the starting equity of 0', () => {
    // Equity -1, -2, 0, -0.5: measured from the start the drawdown is 2 R; measured only from the
    // first trade's equity (-1) it would be 1 R. The start is the reading worse for the trader.
    const s = summarize(trades([-1, -1, 2, -0.5]), { weeks: 1 });
    near(Math.abs(s.maxDD), 2, 1e-12, '|maxDD|');
});

test('wilson: 60 wins of 100 gives about [0.502, 0.691]', () => {
    // centre (0.6 + 1.96^2 / 200) / (1 + 1.96^2 / 100) = 0.619208 / 1.038416 = 0.596301;
    // half 1.96 * sqrt(0.0024 + 0.00009604) / 1.038416 = 0.094300 -> [0.502001, 0.690600]
    const [lo, hi] = wilson(60, 100);
    near(lo, 0.5020007846, 1e-6, 'lo');
    near(hi, 0.6906002539, 1e-6, 'hi');
});

test('wilson: textbook values for 5 / 20, 0 / 10, 10 / 10 and a custom z', () => {
    const check = (got, want, label) => {
        near(got[0], want[0], 1e-6, `${label} lo`);
        near(got[1], want[1], 1e-6, `${label} hi`);
    };
    check(wilson(5, 20), [0.1118600528, 0.4687050100], '5/20');
    check(wilson(0, 10), [0, 0.2775401688], '0/10');
    check(wilson(10, 10), [0.7224598312, 1], '10/10');
    check(wilson(60, 100, 2.576), [0.4714107209, 0.7161435948], '60/100 z=2.576');
});

// Benjamini & Hochberg (1995), the 15 p-values of their worked example, in a shuffled order.
const BH = [0.0459, 0.0001, 0.5719, 0.0095, 0.3240, 0.0278, 1.0, 0.0004, 0.0344, 0.6528, 0.0019, 0.4262, 0.0201, 0.7590, 0.0298];

test('bhFdr: the Benjamini-Hochberg worked example rejects the 4 smallest at q = 0.05', () => {
    // Sorted thresholds k * 0.05 / 15: 0.0033, 0.0067, 0.0100, 0.0133, 0.0167, ... The 4th p-value
    // 0.0095 <= 0.0133 and no later one passes (0.0201 > 0.0167, ..., 1 > 0.05).
    const want = BH.map((p) => p <= 0.0095);
    assert.deepEqual(bhFdr(BH, 0.05), want);
});

test('bhFdr: the default q = 0.10 rejects the 9 smallest of the same example', () => {
    // Thresholds k * 0.10 / 15: the 9th p-value 0.0459 <= 0.06; the 10th 0.3240 > 0.0667.
    const want = BH.map((p) => p <= 0.0459);
    assert.deepEqual(bhFdr(BH), want);
});

test('bhFdr is step-up: a p-value over its own threshold is rejected when a larger one passes', () => {
    // m = 2, q = 0.05: 0.04 > 0.025 but 0.045 <= 0.05, so both are rejected.
    assert.deepEqual(bhFdr([0.045, 0.04], 0.05), [true, true]);
    assert.deepEqual(bhFdr([0.05], 0.05), [true], 'p equal to its threshold is rejected');
    assert.deepEqual(bhFdr([0.3, 0.6, 0.9], 0.1), [false, false, false]);
});

// 400 days: the pattern 1, 0, 0, 2, -1, 1, 0, 1 has mean 4 / 8 = 0.5 exactly and population sd
// sqrt(6 / 8) = 0.866, so the standard error of the mean is 0.866 / 20 = 0.0433.
function patternDays(sign = 1) {
    const out = [];
    for (let k = 0; k < 50; k++) for (const v of [1, 0, 0, 2, -1, 1, 0, 1]) out.push(sign * v);
    return out;
}

test('dayBlockBootstrap: the 95% interval contains the true mean of a simple series', () => {
    const b = dayBlockBootstrap(patternDays(), { B: 2000, seed: 1 });
    near(b.mean, 0.5, 0.01, 'mean per day');
    assert.ok(b.lo < 0.5 && 0.5 < b.hi, `[${b.lo}, ${b.hi}] contains 0.5`);
    // A normal interval would be 0.5 +- 1.96 * 0.0433 = [0.415, 0.585], width 0.170.
    assert.ok(b.hi - b.lo > 0.127 && b.hi - b.lo < 0.212, `width ${b.hi - b.lo} close to 0.170`);
    assert.ok(b.p < 0.01, `p = ${b.p}: a mean 11 standard errors above 0`);
});

test('dayBlockBootstrap: one-sided p that the mean is <= 0', () => {
    const neg = dayBlockBootstrap(patternDays(-1), { B: 2000, seed: 1 });
    assert.ok(neg.p > 0.99, `negative mean: p = ${neg.p}`);
    const flat = [];
    for (let k = 0; k < 200; k++) flat.push(1, -1);
    const zero = dayBlockBootstrap(flat, { B: 2000, seed: 1 });
    assert.ok(zero.p > 0.3 && zero.p < 0.7, `zero mean: p = ${zero.p}`);
});

test('dayBlockBootstrap: deterministic for a seed, different for another seed, no Math.random', () => {
    const rng = mulberry32(42);
    const daily = Array.from({ length: 300 }, () => rng() - 0.3);
    const original = Math.random;
    Math.random = () => {
        throw new Error('Math.random must not be used');
    };
    let a;
    let b;
    let c;
    let d1;
    let d2;
    try {
        a = dayBlockBootstrap(daily, { B: 500, seed: 7 });
        b = dayBlockBootstrap(daily, { B: 500, seed: 7 });
        c = dayBlockBootstrap(daily, { B: 500, seed: 8 });
        d1 = dayBlockBootstrap(daily);
        d2 = dayBlockBootstrap(daily);
    } finally {
        Math.random = original;
    }
    assert.deepEqual(a, b, 'same seed, same result');
    assert.deepEqual(d1, d2, 'default seed, same result');
    assert.notDeepEqual([a.lo, a.hi], [c.lo, c.hi], 'another seed resamples differently');
});

test('splitOf: train to 2022-12-31, validation 2023-2024, test from 2025-01-01, by UTC date', () => {
    assert.equal(splitOf(utc(2018, 1, 1)), 'train');
    assert.equal(splitOf(utc(2022, 12, 31, 23, 59, 59, 999)), 'train');
    // 23:00Z on 31 Dec 2022 is already 1 Jan 2023 in Tokyo: the UTC date decides.
    assert.equal(splitOf(utc(2022, 12, 31, 23, 0)), 'train');
    assert.equal(splitOf(utc(2023, 1, 1)), 'validation');
    assert.equal(splitOf(utc(2024, 12, 31, 23, 59, 59, 999)), 'validation');
    assert.equal(splitOf(utc(2025, 1, 1)), 'test');
    assert.equal(splitOf(utc(2026, 11, 27, 15)), 'test');
});
