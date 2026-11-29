'use strict';
// lib/sim.js, entry side: MKT / STOP / LIMIT fills with the spread on the correct side, the
// 30-minute gap rule for MKT, gaps through an order price, stop slippage, expiry counted in bars
// and pending orders cancelled at exitAtTs.
//
// Common setting: bars are bid prices; US500 (an index: commission 0) with its spread scaled to
// exactly 1.0, so ask = bid + 1 and stop slippage = 0.5 * 1.0 = 0.5. Bars start on Wednesday
// 2024-01-10 14:00 UTC = 09:00 New York, far from the 16:55-18:05 rollover window and from the
// 17:00 financing cut, so cost = 0 and r = gross / (sl * risk).

const test = require('node:test');
const assert = require('node:assert/strict');
const { utc, MIN, makeBars, seqBars, near, expectTrade, exitSpec, costWithSpread } = require('./helpers');
const { simulate } = require('../lib/sim');

const T0 = utc(2024, 1, 10, 14, 0);
const cost = () => costWithSpread('US500', 1);

test('MKT buy fills at the open of bar i + 1 plus the spread and exits at the bid', () => {
    const bars = seqBars(T0, [
        [100, 100.5, 99.5, 100], // 0: decision bar
        [100, 100.8, 99.5, 100.5], // 1: fill at ask 100 + 1 = 101; stop 101 - 2 = 99 not touched
        [100.5, 101, 100, 100.5], // 2: timeBars 1 -> exit at the bid open 100.5
    ]);
    const t = simulate(bars, { i: 0, dir: 1, kind: 'MKT', risk: 2 }, exitSpec({ timeBars: 1 }), cost());
    // gross = 100.5 - 101 = -0.5; r = -0.5 / (1 * 2) = -0.25
    expectTrade(t, { i: 0, fillI: 1, exitI: 2, dir: 1, entry: 101, ref: 101, exit: 100.5, gross: -0.5, r: -0.25, outcome: 'time' });
    near(t.cost, 0, 1e-12, 'cost');
});

test('MKT sell fills at the bid open of bar i + 1 and exits at the ask', () => {
    const bars = seqBars(T0, [
        [100, 100.5, 99.5, 100], // 0
        [100, 100.8, 99.5, 100.5], // 1: fill at bid 100; stop 102 vs ask high 101.8: not touched
        [100.5, 101, 100, 100.5], // 2: exit at ask 100.5 + 1 = 101.5
    ]);
    const t = simulate(bars, { i: 0, dir: -1, kind: 'MKT', risk: 2 }, exitSpec({ timeBars: 1 }), cost());
    // gross = -(101.5 - 100) = -1.5; r = -1.5 / 2 = -0.75
    expectTrade(t, { fillI: 1, exitI: 2, dir: -1, entry: 100, ref: 100, exit: 101.5, gross: -1.5, r: -0.75, outcome: 'time' });
});

test('MKT is skipped when bar i + 1 opens more than 30 minutes after bar i closed', () => {
    // Bar 0 closes at T0 + 5 min; bar 1 opens at T0 + 40 min, 35 minutes later.
    const bars = makeBars([
        [T0, 100, 100.5, 99.5, 100],
        [T0 + 40 * MIN, 100, 100.5, 99.5, 100],
        [T0 + 45 * MIN, 100, 100.5, 99.5, 100],
    ]);
    assert.equal(simulate(bars, { i: 0, dir: 1, kind: 'MKT', risk: 2 }, exitSpec({ timeBars: 1 }), cost()), null);
});

test('MKT still fills when bar i + 1 opens exactly 30 minutes after bar i closed', () => {
    // Bar 0 closes at T0 + 5 min; bar 1 opens at T0 + 35 min: a 30-minute gap is not "more than 30".
    const bars = makeBars([
        [T0, 100, 100.5, 99.5, 100],
        [T0 + 35 * MIN, 100, 100.5, 99.5, 100],
        [T0 + 40 * MIN, 100, 100.5, 99.5, 100],
    ]);
    const t = simulate(bars, { i: 0, dir: 1, kind: 'MKT', risk: 2 }, exitSpec({ timeBars: 1 }), cost());
    expectTrade(t, { fillI: 1, entry: 101 });
});

test('MKT is skipped across the weekend gap', () => {
    // Friday 16:50 EST, then the Sunday 17:05 EST open.
    const bars = makeBars([
        [utc(2024, 1, 12, 21, 50), 100, 100.5, 99.5, 100],
        [utc(2024, 1, 14, 22, 5), 100, 100.5, 99.5, 100],
        [utc(2024, 1, 14, 22, 10), 100, 100.5, 99.5, 100],
    ]);
    assert.equal(simulate(bars, { i: 0, dir: 1, kind: 'MKT', risk: 2 }, exitSpec({ timeBars: 1 }), cost()), null);
});

test('MKT signal on the last bar returns null: there is no bar to fill on', () => {
    const bars = seqBars(T0, [[100, 100.5, 99.5, 100], [100, 100.5, 99.5, 100]]);
    assert.equal(simulate(bars, { i: 1, dir: 1, kind: 'MKT', risk: 2 }, exitSpec({ timeBars: 1 }), cost()), null);
});

test('buy STOP triggers when the ask (high + spread) reaches px and fills at px plus slippage', () => {
    const bars = seqBars(T0, [
        [100, 100.5, 99.5, 100], // 0
        [100, 103.9, 99.8, 103.5], // 1: ask high 104.9 < 105: no trigger
        [103.5, 104.5, 103.2, 104], // 2: bid high 104.5 < 105 but ask high 105.5 >= 105: triggers;
        //                             fill = max(105, 103.5 + 1) + 0.5 = 105.5; stop 105 - 2 = 103 < low 103.2
        [104, 104.5, 103.5, 104], // 3
        [104.5, 105, 104, 104.5], // 4: timeBars 2 after the fill bar -> exit at the bid open 104.5
    ]);
    const sig = { i: 0, dir: 1, kind: 'STOP', px: 105, risk: 2, expireBars: 5 };
    const t = simulate(bars, sig, exitSpec({ timeBars: 2 }), cost());
    // gross = 104.5 - 105.5 = -1; r = -1 / 2 = -0.5
    expectTrade(t, { fillI: 2, exitI: 4, entry: 105.5, ref: 105, exit: 104.5, gross: -1, r: -0.5, outcome: 'time' });
});

test('buy STOP gapping over px fills at the ask open plus slippage, not at px', () => {
    const bars = seqBars(T0, [
        [100, 100.5, 99.5, 100], // 0
        [100, 103, 99.8, 102.5], // 1: ask high 104 < 105
        [106, 106.5, 105.5, 106], // 2: ask open 107 > 105 -> fill max(105, 107) + 0.5 = 107.5
        [106, 106.5, 105.5, 106], // 3: exit at the bid open 106
    ]);
    const sig = { i: 0, dir: 1, kind: 'STOP', px: 105, risk: 2, expireBars: 5 };
    const t = simulate(bars, sig, exitSpec({ timeBars: 1 }), cost());
    // gross = 106 - 107.5 = -1.5; r = -1.5 / 2 = -0.75
    expectTrade(t, { fillI: 2, entry: 107.5, ref: 105, exit: 106, gross: -1.5, r: -0.75 });
});

test('sell STOP triggers when the bid (low) reaches px and fills at px minus slippage', () => {
    const bars = seqBars(T0, [
        [100, 100.5, 99.5, 100], // 0
        [100, 100.2, 95.2, 95.5], // 1: bid low 95.2 > 95: no trigger
        [95.5, 95.8, 94.8, 95], // 2: bid low 94.8 <= 95 (the ask low 95.8 never reached 95): triggers;
        //                         fill = min(95, 95.5) - 0.5 = 94.5; stop 95 + 2 = 97 vs ask high 96.8
        [95, 95.5, 94.5, 95], // 3: exit at the ask open 95 + 1 = 96
    ]);
    const sig = { i: 0, dir: -1, kind: 'STOP', px: 95, risk: 2, expireBars: 5 };
    const t = simulate(bars, sig, exitSpec({ timeBars: 1 }), cost());
    // gross = -(96 - 94.5) = -1.5; r = -0.75
    expectTrade(t, { fillI: 2, exitI: 3, entry: 94.5, ref: 95, exit: 96, gross: -1.5, r: -0.75 });
});

test('sell STOP gapping under px fills at the bid open minus slippage', () => {
    const bars = seqBars(T0, [
        [100, 100.5, 99.5, 100], // 0
        [100, 100.2, 96, 96.5], // 1: low 96 > 95
        [93, 93.5, 92.5, 93], // 2: open 93 < 95 -> fill min(95, 93) - 0.5 = 92.5; ask high 94.5 < stop 97
        [93, 93.5, 92.5, 93], // 3: exit at the ask open 94
    ]);
    const sig = { i: 0, dir: -1, kind: 'STOP', px: 95, risk: 2, expireBars: 5 };
    const t = simulate(bars, sig, exitSpec({ timeBars: 1 }), cost());
    // gross = -(94 - 92.5) = -1.5; r = -0.75
    expectTrade(t, { fillI: 2, entry: 92.5, exit: 94, gross: -1.5, r: -0.75 });
});

test('buy LIMIT fills when the ask (low + spread) reaches px, at px with no price improvement', () => {
    const bars = seqBars(T0, [
        [100, 100.5, 99.5, 100], // 0
        [99, 99.5, 94.5, 96], // 1: the bid touched 94.5 but the ask low 95.5 > 95: no fill
        [96, 96.5, 93.5, 95.5], // 2: ask low 94.5 <= 95 -> fill at 95 (not 94.5); stop 93 < low 93.5
        [95.5, 96, 95, 95.5], // 3: exit at the bid open 95.5
    ]);
    const sig = { i: 0, dir: 1, kind: 'LIMIT', px: 95, risk: 2, expireBars: 5 };
    const t = simulate(bars, sig, exitSpec({ timeBars: 1 }), cost());
    // gross = 95.5 - 95 = 0.5; r = 0.25
    expectTrade(t, { fillI: 2, exitI: 3, entry: 95, ref: 95, exit: 95.5, gross: 0.5, r: 0.25 });
});

test('buy LIMIT on a bar that opens beyond px fills at the ask open', () => {
    const bars = seqBars(T0, [
        [100, 100.5, 99.5, 100], // 0
        [99, 99.5, 96.5, 97], // 1: ask low 97.5 > 95
        [93.5, 94, 93.2, 93.8], // 2: ask open 94.5 < 95 -> fill at 94.5; stop 93 < low 93.2
        [94, 94.5, 93.5, 94], // 3: exit at the bid open 94
    ]);
    const sig = { i: 0, dir: 1, kind: 'LIMIT', px: 95, risk: 2, expireBars: 5 };
    const t = simulate(bars, sig, exitSpec({ timeBars: 1 }), cost());
    // gross = 94 - 94.5 = -0.5; r = -0.25
    expectTrade(t, { fillI: 2, entry: 94.5, ref: 95, exit: 94, gross: -0.5, r: -0.25 });
});

test('sell LIMIT fills when the bid (high) reaches px, at px', () => {
    const bars = seqBars(T0, [
        [100, 100.5, 99.5, 100], // 0
        [101, 104.5, 100.5, 104], // 1: bid high 104.5 < 105 (the ask did reach 105.5): no fill
        [104, 105.5, 103.5, 104.5], // 2: bid high 105.5 >= 105 -> fill at 105; stop 107 vs ask high 106.5
        [104.5, 105, 104, 104.5], // 3: exit at the ask open 105.5
    ]);
    const sig = { i: 0, dir: -1, kind: 'LIMIT', px: 105, risk: 2, expireBars: 5 };
    const t = simulate(bars, sig, exitSpec({ timeBars: 1 }), cost());
    // gross = -(105.5 - 105) = -0.5; r = -0.25
    expectTrade(t, { fillI: 2, exitI: 3, entry: 105, ref: 105, exit: 105.5, gross: -0.5, r: -0.25 });
});

test('sell LIMIT on a bar that opens beyond px fills at the bid open', () => {
    const bars = seqBars(T0, [
        [100, 100.5, 99.5, 100], // 0
        [101, 103, 100.5, 102.5], // 1: high 103 < 105
        [106, 106.5, 105.5, 106], // 2: open 106 > 105 -> fill at 106; stop 105 + 4 = 109 vs ask high 107.5
        [106, 106.5, 105.5, 106], // 3: exit at the ask open 107
    ]);
    const sig = { i: 0, dir: -1, kind: 'LIMIT', px: 105, risk: 4, expireBars: 5 };
    const t = simulate(bars, sig, exitSpec({ timeBars: 1 }), cost());
    // gross = -(107 - 106) = -1; r = -1 / (1 * 4) = -0.25
    expectTrade(t, { fillI: 2, entry: 106, ref: 105, exit: 107, gross: -1, r: -0.25 });
});

test('expireBars counts bars, not minutes: a fill on bar i + 2 four hours later is inside expireBars 2', () => {
    const bars = makeBars([
        [T0, 100, 100.5, 99.5, 100], // 0
        [T0 + 5 * MIN, 100, 101, 99.5, 100.5], // 1: ask high 102 < 105
        [T0 + 245 * MIN, 103.5, 104.5, 103.2, 104], // 2: 18:05Z = 13:05 EST; ask high 105.5 -> fill 105.5
        [T0 + 250 * MIN, 104.5, 105, 104, 104.5], // 3: exit at the bid open 104.5
    ]);
    const sig = { i: 0, dir: 1, kind: 'STOP', px: 105, risk: 2, expireBars: 2 };
    const t = simulate(bars, sig, exitSpec({ timeBars: 1 }), cost());
    // gross = 104.5 - 105.5 = -1; r = -0.5
    expectTrade(t, { fillI: 2, entry: 105.5, exit: 104.5, r: -0.5 });
});

test('a pending order not filled within expireBars bars returns outcome expired with r = 0', () => {
    const bars = seqBars(T0, [
        [100, 100.5, 99.5, 100], // 0
        [100, 101, 99.5, 100.5], // 1: ask high 102
        [100.5, 102, 100, 101.5], // 2: ask high 103
        [103.5, 106, 103.2, 105.5], // 3: ask high 107 would trigger, but it is the 3rd bar after i
        [105.5, 106, 105, 105.5], // 4
    ]);
    const t = simulate(bars, { i: 0, dir: 1, kind: 'STOP', px: 105, risk: 2, expireBars: 2 }, exitSpec({ timeBars: 1 }), cost());
    assert.ok(t, 'expired orders are returned, not null, so fill rates can be counted');
    assert.equal(t.outcome, 'expired');
    assert.equal(t.r, 0);
    // Control: with expireBars 3 the same order fills on bar 3 at max(105, 103.5 + 1) + 0.5 = 105.5
    // (stop 103 under its low 103.2) and leaves at bar 4's open 105.5: gross 0, r 0.
    const f = simulate(bars, { i: 0, dir: 1, kind: 'STOP', px: 105, risk: 2, expireBars: 3 }, exitSpec({ timeBars: 1 }), cost());
    expectTrade(f, { fillI: 3, entry: 105.5, exit: 105.5, r: 0, outcome: 'time' });
});

test('a pending order is cancelled at exitAtTs: a trigger on a bar opening at or after it does not fill', () => {
    const bars = seqBars(T0, [
        [100, 100.5, 99.5, 100], // 0
        [100, 101, 99.5, 100.5], // 1: no trigger
        [103.5, 106, 103.2, 105.5], // 2: would trigger (ask high 107), but opens at exitAtTs
        [105.5, 106, 105, 105.5], // 3
    ]);
    const atBar = simulate(bars, { i: 0, dir: 1, kind: 'STOP', px: 105, risk: 2, expireBars: 10, exitAtTs: bars.ts[2] }, exitSpec(), cost());
    assert.ok(atBar, 'a cancelled order is reported');
    assert.equal(atBar.outcome, 'expired');
    assert.equal(atBar.r, 0);
    // exitAtTs between two bars: the first bar opening after it is already too late.
    const between = simulate(bars, { i: 0, dir: 1, kind: 'STOP', px: 105, risk: 2, expireBars: 10, exitAtTs: bars.ts[2] - 2 * MIN }, exitSpec(), cost());
    assert.equal(between.outcome, 'expired');
    assert.equal(between.r, 0);
});

test('a STOP filled before exitAtTs is closed at the open of the first bar at or after exitAtTs', () => {
    const bars = seqBars(T0, [
        [100, 100.5, 99.5, 100], // 0
        [103.5, 105.5, 103.2, 105], // 1: ask high 106.5 -> fill max(105, 104.5) + 0.5 = 105.5; stop 103 < 103.2
        [105, 105.5, 104.5, 105], // 2
        [106, 106.5, 102, 102.5], // 3: first bar after exitAtTs -> exit at the bid open 106,
        //                           before its stop check (low 102 <= 103)
    ]);
    const sig = { i: 0, dir: 1, kind: 'STOP', px: 105, risk: 2, expireBars: 10, exitAtTs: bars.ts[3] - MIN };
    const t = simulate(bars, sig, exitSpec(), cost());
    // gross = 106 - 105.5 = 0.5; r = 0.25
    expectTrade(t, { fillI: 1, exitI: 3, entry: 105.5, exit: 106, gross: 0.5, r: 0.25, outcome: 'time' });
});
