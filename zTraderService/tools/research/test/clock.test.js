'use strict';
// strategies/clock.js, the smoke-test strategy: a MKT entry at the first bar at or after entryMin
// local time each FX day, closed at exitMin local time through exitAtTs, risk = the day's atr14.

const test = require('node:test');
const assert = require('node:assert/strict');
const { utc, randomFxWeeks, dayOfBar, dayValue, exitSpec } = require('./helpers');
const { assertNoLookahead, makeCtx } = require('./lookahead');
const { simulate } = require('../lib/sim');
const time = require('../lib/time');
const clock = require('../strategies/clock');

const NY = 'America/New_York';
const LON = 'Europe/London';

// Five winter FX weeks, Sunday 7 January 2024 22:00Z to Friday 9 February 21:55Z: 25 FX days of
// continuous 5-minute bars, all on EST / GMT.
const fiveWeeks = () => randomFxWeeks(17, utc(2024, 1, 7), 5);

test('clock module: id, grid, the time (sl 100) and sl1 (sl 1) exits, refExit and generate', () => {
    assert.equal(clock.id, 'clock');
    assert.equal(typeof clock.generate, 'function');
    assert.ok(Array.isArray(clock.grid) && clock.grid.length > 0, 'grid is a non-empty list');
    for (const p of clock.grid) {
        for (const k of ['zone', 'entryMin', 'exitMin', 'dir']) assert.ok(k in p, `grid entry has ${k}`);
    }
    const byId = Object.fromEntries(clock.exits.map((e) => [e.id, e]));
    assert.equal(byId.time.sl, 100);
    assert.equal(byId.time.tp, null);
    assert.equal(byId.sl1.sl, 1);
    assert.equal(byId.sl1.tp, null);
    assert.ok(clock.exits.some((e) => e.id === clock.refExit), 'refExit names one of the exits');
});

// Checks every signal of one parameter set against the specification and returns them.
function checkSignals(params, fill, exitUtc) {
    const bars = fiveWeeks();
    const ctx = makeCtx(bars, 'EURUSD');
    const signals = clock.generate(ctx, params);
    const days = ctx.days;
    const withAtr = [];
    for (let d = 0; d < days.n; d++) if (Number.isFinite(dayValue(ctx.dayFeat, 'atr14', d))) withAtr.push(d);
    assert.equal(days.n, 25);
    assert.ok(withAtr.length >= 8, 'atr14 exists on the later days');
    assert.equal(signals.length, withAtr.length, 'one signal per FX day with an atr14, none without');
    const seen = new Set();
    for (const s of signals) {
        const j = s.i + 1;
        const d = dayOfBar(days, j);
        seen.add(d);
        assert.equal(s.kind, 'MKT');
        assert.equal(s.dir, params.dir);
        // The entry is the first bar at or after entryMin, so the decision is the bar before it.
        const pj = time.localParts(params.zone, bars.ts[j]);
        assert.equal(pj.min, params.entryMin, 'the fill bar opens at entryMin');
        assert.equal(time.localParts(params.zone, bars.ts[s.i]).min, params.entryMin - 5, 'decided on the bar before');
        assert.equal(s.risk, dayValue(ctx.dayFeat, 'atr14', d), 'risk is the atr14 of the FX day');
        assert.equal(s.exitAtTs, utc(pj.y, pj.m, pj.d, exitUtc), 'exitAtTs is exitMin local time on the same date');
        const t = simulate(bars, s, exitSpec({ sl: 100 }), ctx.cost);
        assert.ok(t, 'the session trade completes');
        assert.equal(t.fillI, j);
        assert.equal(bars.ts[t.exitI], s.exitAtTs);
        assert.equal(t.outcome, 'time');
        assert.equal(bars.ts[j], utc(pj.y, pj.m, pj.d, fill));
    }
    assert.equal(seen.size, signals.length, 'at most one signal per FX day');
    return { bars, signals };
}

test('clock: New York 10:00-15:00 long, one MKT signal per FX day filling at 10:00 EST (15:00Z)', () => {
    // 10:00 EST = 15:00Z; 15:00 EST = 20:00Z.
    checkSignals({ zone: NY, entryMin: 600, exitMin: 900, dir: 1 }, 15, 20);
});

test('clock: London 08:00-16:00 short, filling at 08:00 GMT and closing at 16:00 GMT', () => {
    checkSignals({ zone: LON, entryMin: 480, exitMin: 960, dir: -1 }, 8, 16);
});

test('clock passes assertNoLookahead, including cuts right at the entry bar', () => {
    const params = { zone: NY, entryMin: 600, exitMin: 900, dir: 1 };
    const bars = fiveWeeks();
    const at = (t) => Array.from(bars.ts).indexOf(t);
    // Cuts at the 10:00 EST (15:00Z) bar keep the 09:55 decision bar as the last bar of the short
    // run; others fall mid-session, at a day boundary and near the end.
    const cuts = [
        at(utc(2024, 1, 29, 15, 0)), at(utc(2024, 1, 31, 15, 0)), at(utc(2024, 2, 1, 15, 5)),
        at(utc(2024, 2, 5, 17, 0)), at(utc(2024, 2, 6, 22, 0)), bars.n - 1,
    ];
    for (const c of cuts) assert.ok(c > 0, 'cut bar exists');
    const res = assertNoLookahead(clock, params, bars, cuts, { symbol: 'EURUSD' });
    assert.ok(res.signals >= 8);
});
