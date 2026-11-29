'use strict';
// lib/sim.js, exit side: stop before target inside one bar, the fill-bar rule, gaps through the
// stop, exact targets, the short side on the ask, time exits at the open, break-even and trailing
// stops that react to closed bars only, outcome labels and the end of the data.
//
// Common setting (as in sim.fill.test.js): bid bars, US500 with the spread scaled to 1.0 (ask =
// bid + 1, stop slippage 0.5), commission 0, Wednesday 2024-01-10 from 14:00 UTC (09:00 New York),
// so cost = 0 and r = gross / (sl * risk). A MKT buy at an open of 100 fills at 101; with risk 2
// and sl 1 its stop is 99 and a 1R target is 103.

const test = require('node:test');
const assert = require('node:assert/strict');
const { utc, MIN, makeBars, seqBars, expectTrade, exitSpec, costWithSpread } = require('./helpers');
const { simulate } = require('../lib/sim');

const T0 = utc(2024, 1, 10, 14, 0);
const cost = () => costWithSpread('US500', 1);
const BUY = { i: 0, dir: 1, kind: 'MKT', risk: 2 };
const SELL = { i: 0, dir: -1, kind: 'MKT', risk: 2 };

test('stop and target inside the same bar: the stop wins', () => {
    const bars = seqBars(T0, [
        [100, 100.5, 99.5, 100], // 0
        [100, 102, 99.5, 101.5], // 1: fill 101; neither 99 nor 103 reached
        [101.5, 103.5, 98.5, 100], // 2: low 98.5 <= 99 and high 103.5 >= 103 -> stop
    ]);
    const t = simulate(bars, BUY, exitSpec({ tp: 1 }), cost());
    // exit = min(99, 101.5) - 0.5 = 98.5; gross = 98.5 - 101 = -2.5; r = -1.25
    expectTrade(t, { fillI: 1, exitI: 2, entry: 101, exit: 98.5, gross: -2.5, r: -1.25, outcome: 'sl' });
});

test('STOP fill bar: a target touched inside the fill bar is ignored', () => {
    // Buy stop 105, risk 2: bracket stop 103 and 1R target 107, both from the order price.
    const bars = seqBars(T0, [
        [100, 100.5, 99.5, 100], // 0
        [103.5, 108, 103.5, 106], // 1: fill max(105, 104.5) + 0.5 = 105.5; high 108 >= 107 not checked here
        [106, 106.5, 105, 106], // 2: neither 103 nor 107
        [106, 107, 105.5, 106.5], // 3: high 107 >= 107 -> exit at 107
    ]);
    const sig = { i: 0, dir: 1, kind: 'STOP', px: 105, risk: 2, expireBars: 5 };
    const t = simulate(bars, sig, exitSpec({ tp: 1 }), cost());
    // gross = 107 - 105.5 = 1.5; r = 0.75
    expectTrade(t, { fillI: 1, exitI: 3, entry: 105.5, ref: 105, exit: 107, gross: 1.5, r: 0.75, outcome: 'tp' });
});

test('STOP fill bar: the stop-loss is checked inside the fill bar', () => {
    const bars = seqBars(T0, [
        [100, 100.5, 99.5, 100], // 0
        [103.5, 106, 102.8, 103], // 1: fill 105.5; low 102.8 <= stop 103 -> min(103, 103.5) - 0.5 = 102.5
        [103, 103.5, 102.5, 103], // 2
    ]);
    const sig = { i: 0, dir: 1, kind: 'STOP', px: 105, risk: 2, expireBars: 5 };
    const t = simulate(bars, sig, exitSpec({ tp: 1 }), cost());
    // gross = 102.5 - 105.5 = -3; r = -1.5
    expectTrade(t, { fillI: 1, exitI: 1, exit: 102.5, gross: -3, r: -1.5, outcome: 'sl' });
});

test('LIMIT fill bar: a target touched inside the fill bar is ignored', () => {
    // Buy limit 95, risk 2: stop 93, 1R target 97.
    const bars = seqBars(T0, [
        [100, 100.5, 99.5, 100], // 0
        [97.5, 98, 93.8, 96], // 1: ask low 94.8 <= 95 -> fill 95; low 93.8 > 93; high 98 >= 97 not checked
        [96, 96.5, 95.5, 96], // 2
        [96, 97.2, 95.5, 97], // 3: high 97.2 >= 97 -> exit at 97
    ]);
    const sig = { i: 0, dir: 1, kind: 'LIMIT', px: 95, risk: 2, expireBars: 5 };
    const t = simulate(bars, sig, exitSpec({ tp: 1 }), cost());
    // gross = 97 - 95 = 2; r = 1
    expectTrade(t, { fillI: 1, exitI: 3, entry: 95, exit: 97, gross: 2, r: 1, outcome: 'tp' });
});

test('LIMIT fill bar: the stop-loss is checked inside the fill bar', () => {
    const bars = seqBars(T0, [
        [100, 100.5, 99.5, 100], // 0
        [97.5, 98, 92.8, 93.5], // 1: fill 95; low 92.8 <= 93 -> exit min(93, 97.5) - 0.5 = 92.5
        [93.5, 94, 93, 93.5], // 2
    ]);
    const sig = { i: 0, dir: 1, kind: 'LIMIT', px: 95, risk: 2, expireBars: 5 };
    const t = simulate(bars, sig, exitSpec({ tp: 1 }), cost());
    // gross = 92.5 - 95 = -2.5; r = -1.25
    expectTrade(t, { fillI: 1, exitI: 1, exit: 92.5, gross: -2.5, r: -1.25, outcome: 'sl' });
});

test('MKT fill bar: the target is checked (the fill is at the open)', () => {
    const bars = seqBars(T0, [
        [100, 100.5, 99.5, 100], // 0
        [100, 103.2, 99.8, 103], // 1: fill 101; low 99.8 > 99; high 103.2 >= 103 -> exit at 103 in the same bar
        [103, 103.5, 102.5, 103], // 2
    ]);
    const t = simulate(bars, BUY, exitSpec({ tp: 1 }), cost());
    // gross = 103 - 101 = 2; r = 1
    expectTrade(t, { fillI: 1, exitI: 1, exit: 103, gross: 2, r: 1, outcome: 'tp' });
});

test('MKT fill bar: the stop is checked', () => {
    const bars = seqBars(T0, [
        [100, 100.5, 99.5, 100], // 0
        [100, 100.5, 98.8, 99], // 1: fill 101; low 98.8 <= 99 -> exit min(99, 100) - 0.5 = 98.5
        [99, 99.5, 98.5, 99], // 2
    ]);
    const t = simulate(bars, BUY, exitSpec({ tp: 1 }), cost());
    // gross = 98.5 - 101 = -2.5; r = -1.25
    expectTrade(t, { fillI: 1, exitI: 1, exit: 98.5, gross: -2.5, r: -1.25, outcome: 'sl' });
});

test('long gap through the stop exits at the bid open minus slippage, not at the stop', () => {
    const bars = seqBars(T0, [
        [100, 100.5, 99.5, 100], // 0
        [100, 101.5, 99.5, 100], // 1: fill 101, stop 99 not reached
        [97, 97.5, 96.5, 97], // 2: opens at 97 under the stop -> exit min(99, 97) - 0.5 = 96.5
    ]);
    const t = simulate(bars, BUY, exitSpec(), cost());
    // gross = 96.5 - 101 = -4.5; r = -2.25
    expectTrade(t, { exitI: 2, exit: 96.5, gross: -4.5, r: -2.25, outcome: 'sl' });
});

test('short gap through the stop exits at the ask open plus slippage', () => {
    const bars = seqBars(T0, [
        [100, 100.5, 99.5, 100], // 0
        [100, 100.5, 99.5, 100.2], // 1: fill 100 (bid); stop 102 vs ask high 101.5
        [103, 103.5, 102.5, 103], // 2: ask open 104 -> exit max(102, 104) + 0.5 = 104.5
    ]);
    const t = simulate(bars, SELL, exitSpec(), cost());
    // gross = -(104.5 - 100) = -4.5; r = -2.25
    expectTrade(t, { exitI: 2, entry: 100, exit: 104.5, gross: -4.5, r: -2.25, outcome: 'sl' });
});

test('long target: a high exactly at tp is enough, and the exit is exactly tp', () => {
    const bars = seqBars(T0, [
        [100, 100.5, 99.5, 100], // 0
        [100, 102, 99.5, 101.5], // 1: high 102 < 103
        [101.5, 103, 101, 102.5], // 2: high 103 >= 103 -> exit 103
    ]);
    const t = simulate(bars, BUY, exitSpec({ tp: 1 }), cost());
    expectTrade(t, { exitI: 2, exit: 103, gross: 2, r: 1, outcome: 'tp' });
});

test('long target: a bar opening above tp still exits exactly at tp (no gap bonus)', () => {
    const bars = seqBars(T0, [
        [100, 100.5, 99.5, 100], // 0
        [100, 102, 99.5, 101.5], // 1
        [104, 104.5, 103.5, 104], // 2: opens at 104 above the 103 target -> exit 103, not 104
    ]);
    const t = simulate(bars, BUY, exitSpec({ tp: 1 }), cost());
    expectTrade(t, { exitI: 2, exit: 103, gross: 2, r: 1, outcome: 'tp' });
});

test('short stop triggers when the ask (high + spread) reaches it', () => {
    // Short at 100, risk 2: stop 102 and 1R target 98, both compared with the ask.
    const bars = seqBars(T0, [
        [100, 100.5, 99.5, 100], // 0
        [100, 100.5, 99.5, 100], // 1: ask range 100.5 - 101.5
        [100, 101.2, 99.6, 101], // 2: bid high 101.2 < 102 but ask high 102.2 >= 102 -> stop;
        //                          exit max(102, 100 + 1) + 0.5 = 102.5
    ]);
    const t = simulate(bars, SELL, exitSpec({ tp: 1 }), cost());
    // gross = -(102.5 - 100) = -2.5; r = -1.25
    expectTrade(t, { exitI: 2, exit: 102.5, gross: -2.5, r: -1.25, outcome: 'sl' });
});

test('short target triggers when the ask (low + spread) reaches tp and exits at tp', () => {
    const bars = seqBars(T0, [
        [100, 100.5, 99.5, 100], // 0
        [100, 100.5, 99.5, 100], // 1
        [99, 99.5, 97.5, 98], // 2: the bid touched 97.5 but the ask low 98.5 > 98: no exit
        [98, 98.5, 97, 97.5], // 3: ask low 98 <= 98 -> exit at 98
    ]);
    const t = simulate(bars, SELL, exitSpec({ tp: 1 }), cost());
    // gross = -(98 - 100) = 2; r = 1
    expectTrade(t, { exitI: 3, exit: 98, gross: 2, r: 1, outcome: 'tp' });
});

test('timeBars: exit at the open of the bar timeBars after the fill bar, before its stop and target', () => {
    const bars = seqBars(T0, [
        [100, 100.5, 99.5, 100], // 0
        [100, 101.5, 99.5, 101], // 1: fill bar
        [101, 102, 100, 101.5], // 2
        [101.5, 104, 98, 99], // 3 = fill + 2: exit at its open 101.5, although its low 98 <= 99 and
        //                       its high 104 >= 103
    ]);
    const t = simulate(bars, BUY, exitSpec({ tp: 1, timeBars: 2 }), cost());
    // gross = 101.5 - 101 = 0.5; r = 0.25
    expectTrade(t, { fillI: 1, exitI: 3, exit: 101.5, gross: 0.5, r: 0.25, outcome: 'time' });
});

test('timeBars on a short exits at the ask open, before that bar\'s stop', () => {
    const bars = seqBars(T0, [
        [100, 100.5, 99.5, 100], // 0
        [100, 100.5, 99, 99.5], // 1: fill 100; ask high 101.5 < 102
        [99.5, 103, 99, 102], // 2: exit at ask open 99.5 + 1 = 100.5 (its ask high 104 would stop)
    ]);
    const t = simulate(bars, SELL, exitSpec({ timeBars: 1 }), cost());
    // gross = -(100.5 - 100) = -0.5; r = -0.25
    expectTrade(t, { exitI: 2, exit: 100.5, gross: -0.5, r: -0.25, outcome: 'time' });
});

test('exitAtTs: exit at the open of the first bar at or after it, across missing bars, before its stop', () => {
    const bars = makeBars([
        [T0, 100, 100.5, 99.5, 100], // 0
        [T0 + 5 * MIN, 100, 101.5, 99.5, 101], // 1: fill 101
        [T0 + 10 * MIN, 101, 102, 100.5, 101.5], // 2
        [T0 + 45 * MIN, 102, 102.5, 98, 98.5], // 3: first bar at or after T0 + 30 min -> exit at 102
        [T0 + 50 * MIN, 98.5, 99, 98, 98.5], // 4
    ]);
    const t = simulate(bars, Object.assign({}, BUY, { exitAtTs: T0 + 30 * MIN }), exitSpec(), cost());
    // gross = 102 - 101 = 1; r = 0.5 (the stop 99 under bar 3's low is never reached)
    expectTrade(t, { exitI: 3, exit: 102, gross: 1, r: 0.5, outcome: 'time' });
});

test('break-even moves the stop only from the bar after the trigger; outcome be', () => {
    // be { at: 1, lock: 0 }: once the bid high reaches 101 + 1 * 2 = 103 the stop becomes 101.
    const bars = seqBars(T0, [
        [100, 100.5, 99.5, 100], // 0
        [100, 101.5, 99.5, 101], // 1: fill 101
        [101, 103.5, 100.5, 102], // 2: high 103.5 triggers break-even for the NEXT bar; its own low
        //                           100.5 is under 101 but the stop in this bar is still 99
        [102, 102.5, 100.8, 101], // 3: low 100.8 <= 101 -> exit min(101, 102) - 0.5 = 100.5
    ]);
    const t = simulate(bars, BUY, exitSpec({ be: { at: 1, lock: 0 } }), cost());
    // gross = 100.5 - 101 = -0.5; r = -0.25
    expectTrade(t, { exitI: 3, exit: 100.5, gross: -0.5, r: -0.25, outcome: 'be' });
});

test('break-even triggers when the move equals at * risk and locks lock * risk', () => {
    // be { at: 1.5, lock: 0.5 }: trigger at 101 + 1.5 * 2 = 104, new stop 101 + 0.5 * 2 = 102.
    const bars = seqBars(T0, [
        [100, 100.5, 99.5, 100], // 0
        [100, 102, 99.5, 101.5], // 1: fill 101
        [101.5, 104, 101, 103.5], // 2: high exactly 104 -> stop 102 from bar 3
        [103.5, 104, 101.8, 102], // 3: low 101.8 <= 102 -> exit min(102, 103.5) - 0.5 = 101.5
    ]);
    const t = simulate(bars, BUY, exitSpec({ be: { at: 1.5, lock: 0.5 } }), cost());
    // gross = 101.5 - 101 = 0.5; r = 0.25
    expectTrade(t, { exitI: 3, exit: 101.5, gross: 0.5, r: 0.25, outcome: 'be' });
});

test('break-even never moves the stop backwards', () => {
    // be { at: 1, lock: -1.5 }: the break-even level 101 - 3 = 98 is under the stop 99, so the stop
    // must stay at 99 and the trade is stopped by the original stop.
    const bars = seqBars(T0, [
        [100, 100.5, 99.5, 100], // 0
        [100, 103.5, 99.5, 103], // 1: fill 101; high 103.5 reaches the trigger 103
        [103, 103.5, 98.5, 99], // 2: low 98.5 <= 99 (but > 98) -> exit min(99, 103) - 0.5 = 98.5
    ]);
    const t = simulate(bars, BUY, exitSpec({ be: { at: 1, lock: -1.5 } }), cost());
    // gross = 98.5 - 101 = -2.5; r = -1.25
    expectTrade(t, { exitI: 2, exit: 98.5, gross: -2.5, r: -1.25, outcome: 'sl' });
});

test('trailing stop: starts at from, follows dist behind the best bid, moves only in steps of step', () => {
    // trail { from: 1, dist: 1, step: 0.5 } with risk 2: active once the high is 101 + 2 = 103,
    // stop = best - 2, moved only when that raises it by at least 1.
    const bars = seqBars(T0, [
        [100, 100.5, 99.5, 100], // 0
        [100, 101.5, 99.5, 101], // 1: fill 101; best 101.5 (+0.5) < +2: not active
        [101, 103.5, 100.5, 103], // 2: best 103.5 (+2.5) -> stop 101.5 (+2.5 over 99) from bar 3
        [103, 104.25, 102, 104], // 3: low 102 > 101.5; best 104.25 -> 102.25 is only +0.75: stays 101.5
        [104, 104.75, 102, 102.5], // 4: low 102 > 101.5 (a stop moved to 102.25 would be hit here);
        //                            best 104.75 -> 102.75 is +1.25: stop 102.75 from bar 5
        [103, 103.25, 102.5, 102.75], // 5: low 102.5 <= 102.75 -> exit min(102.75, 103) - 0.5 = 102.25
    ]);
    const t = simulate(bars, BUY, exitSpec({ trail: { from: 1, dist: 1, step: 0.5 } }), cost());
    // gross = 102.25 - 101 = 1.25; r = 0.625
    expectTrade(t, { exitI: 5, exit: 102.25, gross: 1.25, r: 0.625, outcome: 'trail' });
});

test('trailing stop does not start before the move reaches from * risk', () => {
    // trail { from: 1.5, dist: 0.5, step: 0 }: active only from a high of 101 + 3 = 104.
    const bars = seqBars(T0, [
        [100, 100.5, 99.5, 100], // 0
        [100, 101.5, 99.5, 101], // 1: fill 101
        [101, 103.5, 100.5, 103], // 2: best 103.5 (+2.5 < +3): no trailing (it would be 102.5)
        [103, 103.5, 102, 102.5], // 3: low 102 is far above the stop 99
        [102.5, 103, 102, 102.5], // 4 = fill + 3: time exit at 102.5
    ]);
    const t = simulate(bars, BUY, exitSpec({ trail: { from: 1.5, dist: 0.5, step: 0 }, timeBars: 3 }), cost());
    // gross = 102.5 - 101 = 1.5; r = 0.75
    expectTrade(t, { exitI: 4, exit: 102.5, gross: 1.5, r: 0.75, outcome: 'time' });
});

test('break-even does not pull a trailing stop back; the trade ends on the trailing stop', () => {
    // be { at: 1, lock: 0 } -> 101; trail { from: 1, dist: 0.5, step: 0 } -> best - 1.
    const bars = seqBars(T0, [
        [100, 100.5, 99.5, 100], // 0
        [100, 101.5, 99.5, 101], // 1: fill 101
        [101, 104, 100.8, 103.5], // 2: low 100.8 > 99; best 104: break-even 101, trailing 103 -> stop 103 from bar 3
        [103.5, 103.8, 102.8, 103], // 3: low 102.8 <= 103 -> exit min(103, 103.5) - 0.5 = 102.5
    ]);
    const ex = exitSpec({ be: { at: 1, lock: 0 }, trail: { from: 1, dist: 0.5, step: 0 } });
    const t = simulate(bars, BUY, ex, cost());
    // gross = 102.5 - 101 = 1.5; r = 0.75
    expectTrade(t, { exitI: 3, exit: 102.5, gross: 1.5, r: 0.75, outcome: 'trail' });
});

test('short trailing stop follows the best ask (ambiguous: best price measured on the ask)', () => {
    // Short at 100, risk 2, trail { from: 1, dist: 1, step: 0 }. The best price of a short is read
    // on the ask, like mfeR. (On the bid the stop would be 97 + 2 = 99 and the exit 100.0.)
    const bars = seqBars(T0, [
        [100, 100.5, 99.5, 100], // 0
        [100, 100.5, 99, 99.5], // 1: fill 100; best ask 99 + 1 = 100 (+0)
        [99.5, 99.8, 97, 97.5], // 2: best ask 98 (+2 = 1R) -> stop 98 + 2 = 100 from bar 3
        [98.5, 99.2, 98, 99], // 3: ask high 100.2 >= 100 -> exit max(100, 98.5 + 1) + 0.5 = 100.5
    ]);
    const t = simulate(bars, SELL, exitSpec({ trail: { from: 1, dist: 1, step: 0 } }), cost());
    // gross = -(100.5 - 100) = -0.5; r = -0.25
    expectTrade(t, { exitI: 3, exit: 100.5, gross: -0.5, r: -0.25, outcome: 'trail' });
});

test('STOP order bracket: stop and target are measured from px, not from the fill price', () => {
    // Buy stop 105, risk 2, sl 1, tp 2: stop 103 and target 109 even after a gap fill at 108.5.
    const bars = seqBars(T0, [
        [100, 100.5, 99.5, 100], // 0
        [107, 107.5, 106.5, 107], // 1: gap -> fill max(105, 108) + 0.5 = 108.5
        [107.5, 109, 106, 108], // 2: low 106 > 103 (a stop from the fill, 106.5, would be hit);
        //                         high 109 >= 109 -> exit at 109
    ]);
    const sig = { i: 0, dir: 1, kind: 'STOP', px: 105, risk: 2, expireBars: 5 };
    const t = simulate(bars, sig, exitSpec({ tp: 2 }), cost());
    // gross = 109 - 108.5 = 0.5; r = 0.25
    expectTrade(t, { fillI: 1, exitI: 2, ref: 105, entry: 108.5, exit: 109, gross: 0.5, r: 0.25, outcome: 'tp' });
});

test('sl defaults to 1 when the exit specification leaves it out', () => {
    const bars = seqBars(T0, [
        [100, 100.5, 99.5, 100], // 0
        [100, 101, 99.5, 100.5], // 1: fill 101; stop 101 - 1 * 2 = 99
        [100.5, 101, 98.8, 99], // 2: low 98.8 <= 99 -> exit 99 - 0.5 = 98.5
    ]);
    const t = simulate(bars, BUY, { tp: null, timeBars: null, be: null, trail: null }, cost());
    // r = (98.5 - 101) / (1 * 2) = -1.25
    expectTrade(t, { exitI: 2, exit: 98.5, r: -1.25, outcome: 'sl' });
});

test('a trade still open at the end of the data is discarded (null)', () => {
    const bars = seqBars(T0, [
        [100, 100.5, 99.5, 100],
        [100, 101, 99.5, 100.5],
        [100.5, 101.5, 100, 101], // neither the stop 99 nor the 2R target 105 is ever reached
    ]);
    assert.equal(simulate(bars, BUY, exitSpec({ tp: 2 }), cost()), null);
});

test('STOP fill bar opening under the stop (ambiguous): the literal min(stop, open) exit is used', () => {
    // The bar opens at 100, rallies through 105 (fill 105.5) and falls to 99. Rule 1 applied as
    // written gives min(103, 100) - 0.5 = 99.5, below any price the position can have seen; a
    // realistic fill would be 103 - 0.5 = 102.5. The literal rule is the worse one for the trader.
    const bars = seqBars(T0, [
        [100, 100.5, 99.5, 100], // 0
        [100, 106, 99, 103], // 1: ask high 107 -> fill max(105, 101) + 0.5 = 105.5; low 99 <= 103
        [103, 103.5, 102.5, 103], // 2
    ]);
    const sig = { i: 0, dir: 1, kind: 'STOP', px: 105, risk: 2, expireBars: 5 };
    const t = simulate(bars, sig, exitSpec(), cost());
    // gross = 99.5 - 105.5 = -6; r = -3
    expectTrade(t, { fillI: 1, exitI: 1, exit: 99.5, gross: -6, r: -3, outcome: 'sl' });
});
