'use strict';
// lib/sim.js, money: R in units of the stop actually used, commission as a fraction of the entry
// price, financing per 17:00 New York crossed (three nights on the Wednesday rollover of fx and
// metal), spreadMult, the rollover spread multiplier, and mfeR / maeR.

const test = require('node:test');
const assert = require('node:assert/strict');
const { utc, MIN, makeBars, seqBars, near, expectTrade, exitSpec, costWithSpread } = require('./helpers');
const { simulate } = require('../lib/sim');
const { costFor } = require('../lib/costs');

// Wednesday 2024-01-10 14:00 UTC = 09:00 New York.
const T0 = utc(2024, 1, 10, 14, 0);
const unit = () => costWithSpread('US500', 1); // index, commission 0, spread 1.0, slippage 0.5
const BUY = { i: 0, dir: 1, kind: 'MKT', risk: 2 };

test('r = (gross - cost) / (1 * risk) with sl = 1', () => {
    const bars = seqBars(T0, [
        [100, 100.5, 99.5, 100], // 0
        [100, 101.5, 99.5, 101], // 1: fill 101; stop 99; 2R target 101 + 2 * 2 = 105
        [101, 105, 100.5, 104.5], // 2: high 105 -> exit 105
    ]);
    const t = simulate(bars, BUY, exitSpec({ tp: 2 }), unit());
    // gross = 105 - 101 = 4; cost 0; r = 4 / (1 * 2) = 2
    expectTrade(t, { exit: 105, gross: 4, r: 2, outcome: 'tp' });
    near(t.cost, 0, 1e-12, 'cost');
});

test('r = (gross - cost) / (2 * risk) with sl = 2: R is in units of the stop actually used', () => {
    const bars = seqBars(T0, [
        [100, 100.5, 99.5, 100], // 0
        [100, 101.5, 98, 101], // 1: fill 101; low 98 is above the sl = 2 stop 101 - 4 = 97
        //                        (the sl = 1 stop 99 would have been hit)
        [101, 105, 100.5, 104.5], // 2: target 101 + 2 * 2 = 105 -> exit 105
    ]);
    const t = simulate(bars, BUY, exitSpec({ sl: 2, tp: 2 }), unit());
    // gross = 4; r = 4 / (2 * 2) = 1
    expectTrade(t, { exit: 105, gross: 4, r: 1, outcome: 'tp' });
});

test('commission is a fraction of the entry price (XAUUSD long)', () => {
    // XAUUSD seed: spread 0.15, commission 0.00006, metal. Risk 5: stop 1995.15, 2R target 2010.15.
    const bars = seqBars(T0, [
        [2000, 2000.5, 1999.5, 2000], // 0
        [2000, 2001, 1999, 2000.5], // 1: fill 2000 + 0.15 = 2000.15
        [2000.5, 2010.5, 2000, 2010], // 2: high 2010.5 >= 2010.15 -> exit 2010.15
    ]);
    const t = simulate(bars, { i: 0, dir: 1, kind: 'MKT', risk: 5 }, exitSpec({ tp: 2 }), costFor('XAUUSD'));
    // gross = 2010.15 - 2000.15 = 10; cost = 0.00006 * 2000.15 = 0.120009
    // r = (10 - 0.120009) / 5 = 1.9759982
    expectTrade(t, { entry: 2000.15, exit: 2010.15, gross: 10, cost: 0.120009, r: 1.9759982, outcome: 'tp' });
});

test('commission on a short is a fraction of its bid entry price (XAUUSD short)', () => {
    // Short at the bid 2000, risk 5: stop 2005 and 2R target 1990, both on the ask.
    const bars = seqBars(T0, [
        [2000, 2000.5, 1999.5, 2000], // 0
        [2000, 2001, 1999, 1999.5], // 1: fill 2000; ask range 1999.15 - 2001.15
        [1999.5, 2000, 1989.5, 1990], // 2: ask low 1989.65 <= 1990 -> exit 1990
    ]);
    const t = simulate(bars, { i: 0, dir: -1, kind: 'MKT', risk: 5 }, exitSpec({ tp: 2 }), costFor('XAUUSD'));
    // gross = -(1990 - 2000) = 10; cost = 0.00006 * 2000 = 0.12; r = (10 - 0.12) / 5 = 1.976
    expectTrade(t, { entry: 2000, exit: 1990, gross: 10, cost: 0.12, r: 1.976, outcome: 'tp' });
});

// MKT buy filled at 20:00 UTC (15:00 EST) on fillDay and closed by exitAtTs at 15:00 UTC (10:00
// EST) on exitDay; opens 2000 -> 2001 for XAUUSD, 5000 -> 5010 for US500.
function overnight(symbol, dir, fillDay, exitDay) {
    const [y, m, d] = fillDay;
    const [ey, em, ed] = exitDay;
    const metal = symbol === 'XAUUSD';
    const up = dir > 0;
    const rows = metal
        ? [
            [utc(y, m, d, 19, 55), 2000, 2000.5, 1999.5, 2000],
            [utc(y, m, d, 20, 0), 2000, 2001, 1999.5, 2000.5],
            [utc(y, m, d, 20, 5), 2000.5, 2001, 2000, 2000.5],
            [utc(ey, em, ed, 14, 55), 2000.5, 2001.5, 2000, 2001],
            [utc(ey, em, ed, 15, 0), 2001, 2001.5, 2000.5, 2001],
        ]
        : [
            [utc(y, m, d, 19, 55), 5000, 5001, 4999, 5000],
            [utc(y, m, d, 20, 0), 5000, 5002, 4999, 5001],
            [utc(y, m, d, 20, 5), 5001, 5002, 5000, 5001],
            up ? [utc(ey, em, ed, 14, 55), 5005, 5010, 5004, 5009] : [utc(ey, em, ed, 14, 55), 4995, 4996, 4989, 4990],
            up ? [utc(ey, em, ed, 15, 0), 5010, 5012, 5008, 5011] : [utc(ey, em, ed, 15, 0), 4990, 4992, 4988, 4991],
        ];
    const bars = makeBars(rows);
    const sig = { i: 0, dir, kind: 'MKT', risk: metal ? 5 : 10, exitAtTs: utc(ey, em, ed, 15, 0) };
    return simulate(bars, sig, exitSpec(), costFor(symbol));
}

test('financing: one ordinary night (Tuesday 17:00 New York) at the long rate, XAUUSD', () => {
    const t = overnight('XAUUSD', 1, [2024, 1, 9], [2024, 1, 10]);
    // entry 2000.15, exit 2001 (bid open): gross 0.85.
    // financing = 0.02 / 365 * 2000.15 = 0.109597260274; commission 0.00006 * 2000.15 = 0.120009
    // cost = 0.229606260274; r = (0.85 - 0.229606260274) / 5 = 0.124078747945
    expectTrade(t, { entry: 2000.15, exit: 2001, gross: 0.85, cost: 0.229606260274, r: 0.124078747945, nights: 1, outcome: 'time' });
});

test('financing: the Wednesday 17:00 New York rollover counts three nights for metal', () => {
    const t = overnight('XAUUSD', 1, [2024, 1, 10], [2024, 1, 11]);
    // financing = 3 * 0.02 / 365 * 2000.15 = 0.328791780822; cost = 0.120009 + 0.328791780822
    // = 0.448800780822; r = (0.85 - 0.448800780822) / 5 = 0.080239843836
    // (trade.nights is not checked here: the field may hold the one crossing or the three nights.)
    expectTrade(t, { gross: 0.85, cost: 0.448800780822, r: 0.080239843836 });
});

test('financing: an index has no triple Wednesday and pays its long rate (US500 7%)', () => {
    const t = overnight('US500', 1, [2024, 1, 10], [2024, 1, 11]);
    // US500 seed spread 0.5: entry 5000.5, exit 5010, gross 9.5.
    // financing = 1 * 0.07 / 365 * 5000.5 = 350.035 / 365 = 0.959; commission 0
    // r = (9.5 - 0.959) / 10 = 0.8541
    expectTrade(t, { entry: 5000.5, exit: 5010, gross: 9.5, cost: 0.959, r: 0.8541, nights: 1 });
});

test('financing: a short pays the short rate (US500 2%)', () => {
    const t = overnight('US500', -1, [2024, 1, 10], [2024, 1, 11]);
    // entry 5000 (bid), exit at the ask open 4990 + 0.5 = 4990.5: gross = -(4990.5 - 5000) = 9.5
    // financing = 0.02 / 365 * 5000 = 0.273972602740; r = (9.5 - 0.273972602740) / 10 = 0.922602739726
    expectTrade(t, { entry: 5000, exit: 4990.5, gross: 9.5, cost: 0.273972602740, r: 0.922602739726, nights: 1 });
});

test('financing: an index held from Friday to Monday is charged for each 17:00 New York crossed (3)', () => {
    const t = overnight('US500', 1, [2024, 1, 12], [2024, 1, 15]);
    // Friday, Saturday and Sunday 17:00 New York: 3 nights. financing = 3 * 0.959 = 2.877
    // r = (9.5 - 2.877) / 10 = 0.6623
    expectTrade(t, { gross: 9.5, cost: 2.877, r: 0.6623, nights: 3 });
});

test('financing: metal held Friday to Monday pays 1 night; the weekend is in the Wednesday triple', () => {
    // The specification charges fx and metal three nights at the Wednesday rollover, which is how
    // the broker pays for the weekend. Charging Friday-to-Monday three nights as well would bill
    // the weekend twice (9 nights a week), so one night is the correct reading.
    const t = overnight('XAUUSD', 1, [2024, 1, 12], [2024, 1, 15]);
    // financing = 1 * 0.109597260274; cost = 0.448800780822 - 2 * 0.109597260274 = 0.229606260274
    // r = (0.85 - 0.229606260274) / 5 = 0.124078747945
    expectTrade(t, { gross: 0.85, cost: 0.229606260274, r: 0.124078747945 });
});

test('spreadMult multiplies the spread for the long entry and for the short exit (EURUSD x3)', () => {
    const bars = seqBars(T0, [
        [1.1, 1.1005, 1.0995, 1.1], // 0
        [1.1, 1.1005, 1.0995, 1.1002], // 1: fill bar
        [1.1002, 1.1006, 1.0998, 1.1004], // 2: timeBars 1 exit at its open
    ]);
    const ex = exitSpec({ timeBars: 1 });
    const x3 = costFor('EURUSD', { spreadMult: 3 }); // spread 3 * 0.00002 = 0.00006
    const long = simulate(bars, { i: 0, dir: 1, kind: 'MKT', risk: 0.001 }, ex, x3);
    // entry 1.1 + 0.00006 = 1.10006; exit 1.1002; gross 0.00014; commission 0.00006 * 1.10006
    // = 0.0000660036; r = (0.00014 - 0.0000660036) / 0.001 = 0.0739964
    expectTrade(long, { entry: 1.10006, exit: 1.1002, gross: 0.00014, cost: 0.0000660036, r: 0.0739964 });
    const short = simulate(bars, { i: 0, dir: -1, kind: 'MKT', risk: 0.001 }, ex, x3);
    // entry 1.1 (bid); exit at the ask 1.1002 + 0.00006 = 1.10026; gross -0.00026;
    // commission 0.00006 * 1.1 = 0.000066; r = (-0.00026 - 0.000066) / 0.001 = -0.326
    expectTrade(short, { entry: 1.1, exit: 1.10026, gross: -0.00026, cost: 0.000066, r: -0.326 });
    // spreadMult 1 is the seed spread: entry 1.1 + 0.00002.
    near(simulate(bars, { i: 0, dir: 1, kind: 'MKT', risk: 0.001 }, ex, costFor('EURUSD', { spreadMult: 1 })).entry, 1.10002, 1e-12, 'x1 entry');
});

// MKT buy whose fill bar opens at fillTs (open 100, spread 1.0 outside the window): the entry
// shows the spread used on that bar.
function entryAt(fillTs, opts) {
    const bars = makeBars([
        [fillTs - 5 * MIN, 100, 100.5, 99.5, 100],
        [fillTs, 100, 100.5, 99.5, 100],
        [fillTs + 5 * MIN, 100, 100.5, 99.5, 100],
    ]);
    const t = simulate(bars, { i: 0, dir: 1, kind: 'MKT', risk: 10 }, exitSpec({ timeBars: 1 }), costWithSpread('US500', 1, opts));
    assert.ok(t, 'trade');
    return t.entry;
}

test('rollover: fills on bars inside 16:55-18:05 New York pay rolloverMult (5) times the spread', () => {
    // Winter: 16:55 EST = 21:55Z, 18:00 EST = 23:00Z. Entry = 100 + 5 * 1.0 = 105.
    near(entryAt(utc(2024, 1, 9, 21, 55)), 105, 1e-9, '16:55 EST');
    near(entryAt(utc(2024, 1, 9, 23, 0)), 105, 1e-9, '18:00 EST');
    // Summer: 16:55 EDT = 20:55Z.
    near(entryAt(utc(2024, 7, 9, 20, 55)), 105, 1e-9, '16:55 EDT');
});

test('rollover: fills outside the window pay the plain spread', () => {
    // 16:50 EST = 21:50Z; 18:10 EST = 23:10Z; 20:55Z in winter is 15:55 EST. Entry = 100 + 1.
    near(entryAt(utc(2024, 1, 9, 21, 50)), 101, 1e-9, '16:50 EST');
    near(entryAt(utc(2024, 1, 9, 23, 10)), 101, 1e-9, '18:10 EST');
    near(entryAt(utc(2024, 1, 9, 20, 55)), 101, 1e-9, '15:55 EST');
});

test('rollover: rolloverMult is an option of costFor (1 disables it, 3 triples the spread)', () => {
    near(entryAt(utc(2024, 1, 9, 21, 55), { rolloverMult: 1 }), 101, 1e-9, 'x1');
    near(entryAt(utc(2024, 1, 9, 21, 55), { rolloverMult: 3 }), 103, 1e-9, 'x3');
});

test('rollover: a short exit inside the window pays the widened ask', () => {
    // Short filled at 21:00Z (16:00 EST) at the bid 100, closed by exitAtTs at the open of the
    // 21:55Z (16:55 EST) bar: ask = 100 + 5 * 1.0 = 105. Risk 10: stop 110 never reached.
    const bars = makeBars([
        [utc(2024, 1, 9, 20, 55), 100, 100.5, 99.5, 100],
        [utc(2024, 1, 9, 21, 0), 100, 100.5, 99.5, 100],
        [utc(2024, 1, 9, 21, 50), 100, 100.5, 99.5, 100],
        [utc(2024, 1, 9, 21, 55), 100, 100.5, 99.5, 100],
    ]);
    const sig = (exitAtTs) => ({ i: 0, dir: -1, kind: 'MKT', risk: 10, exitAtTs });
    const inWindow = simulate(bars, sig(utc(2024, 1, 9, 21, 55)), exitSpec(), unit());
    // gross = -(105 - 100) = -5; r = -5 / 10 = -0.5
    expectTrade(inWindow, { exitI: 3, entry: 100, exit: 105, gross: -5, r: -0.5, outcome: 'time' });
    // Closed one bar earlier, at the 21:50Z (16:50 EST) open: ask = 100 + 1.
    const before = simulate(bars, sig(utc(2024, 1, 9, 21, 50)), exitSpec(), unit());
    expectTrade(before, { exitI: 2, exit: 101, gross: -1, r: -0.1 });
});

test('mfeR / maeR of a long are measured on the bid from the entry, in units of risk', () => {
    const bars = seqBars(T0, [
        [100, 100.5, 99.5, 100], // 0
        [100, 102, 99.6, 101.5], // 1: fill 101; low 99.6 > stop 99
        [101.5, 104.5, 100.6, 103], // 2: best bid 104.5
        [103, 103.5, 98, 99], // 3: low 98 <= 99 -> exit min(99, 103) - 0.5 = 98.5; worst bid 98
    ]);
    const t = simulate(bars, BUY, exitSpec(), unit());
    expectTrade(t, { exitI: 3, exit: 98.5, r: -1.25, outcome: 'sl' });
    // mfeR = (104.5 - 101) / 2 = 1.75; maeR = (98 - 101) / 2 = -1.5 (the sign convention is not
    // specified, so the size is checked).
    near(t.mfeR, 1.75, 1e-9, 'mfeR');
    near(Math.abs(t.maeR), 1.5, 1e-9, '|maeR|');
});

test('mfeR / maeR of a short are measured on the ask', () => {
    const bars = seqBars(T0, [
        [100, 100.5, 99.5, 100], // 0
        [100, 100.5, 99, 99.5], // 1: fill 100 (bid); ask range 100 - 101.5
        [99, 99.5, 96.5, 97], // 2: ask range 97.5 - 100.5
        [97.5, 98, 97, 97.5], // 3 = fill + 2: exit at the ask open 98.5 (ask range 98 - 99)
    ]);
    const t = simulate(bars, { i: 0, dir: -1, kind: 'MKT', risk: 2 }, exitSpec({ timeBars: 2 }), unit());
    // gross = -(98.5 - 100) = 1.5; r = 0.75
    expectTrade(t, { exitI: 3, exit: 98.5, gross: 1.5, r: 0.75, outcome: 'time' });
    // Best ask 97.5: mfeR = (100 - 97.5) / 2 = 1.25. Worst ask 101.5: maeR = (100 - 101.5) / 2 = -0.75.
    // (On the bid they would be 1.75 and -0.25.)
    near(t.mfeR, 1.25, 1e-9, 'mfeR');
    near(Math.abs(t.maeR), 0.75, 1e-9, '|maeR|');
});
