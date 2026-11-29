'use strict';
// Reusable look-ahead check for strategy modules.
//
//   assertNoLookahead(strategyModule, params, bars, cuts[, { symbol }])
//
// Signals are generated once on the full bars and once on the bars that existed before each cut
// (indices 0 .. cut - 1, with days, day features, aggregates and costs rebuilt from that shorter
// history, exactly as run.js would build them). Every signal with i < cut must be identical in both
// runs. A strategy that reads anything after bar i - the next bar, the rest of the current FX day,
// an unfinished slow bar - produces a different or missing signal near the cut and fails.
//
// Keeping only bars < cut (not <= cut) makes bar i = cut - 1 the last bar of the short run, so even
// a one-bar peek is caught for the signal at cut - 1.
//
// The full-run signals are also checked against the signal contract of the specification.

const assert = require('node:assert/strict');
const { truncateBars } = require('./helpers');

const KINDS = new Set(['MKT', 'STOP', 'LIMIT']);

// The ctx of the specification: { symbol, bars, days, dayFeat, time, feat, cost, agg(minutes) }.
function makeCtx(bars, symbol) {
    const time = require('../lib/time');
    const data = require('../lib/data');
    const feat = require('../lib/features');
    const { costFor } = require('../lib/costs');
    const cache = new Map();
    const days = data.fxDays(bars);
    return {
        symbol,
        bars,
        days,
        dayOf: data.dayOfBar(days, bars.n), // as in run.js
        dayFeat: feat.buildDayFeatures(bars, days),
        time,
        feat,
        cost: costFor(symbol),
        agg(minutes) {
            if (!cache.has(minutes)) cache.set(minutes, data.aggregate(bars, minutes));
            return cache.get(minutes);
        },
    };
}

// Plain, ordered copies so the comparison does not depend on emission order or prototypes.
function normalise(signals) {
    assert.ok(Array.isArray(signals), 'generate() returns an array');
    const list = signals.map((s) => Object.assign({}, s));
    const key = (s) => JSON.stringify(s);
    list.sort((a, b) => (a.i - b.i) || (key(a) < key(b) ? -1 : key(a) > key(b) ? 1 : 0));
    return list;
}

function checkContract(signals, bars, label) {
    for (const s of signals) {
        const where = `${label}: signal ${JSON.stringify(s)}`;
        assert.ok(Number.isInteger(s.i) && s.i >= 0 && s.i < bars.n, `${where}: i is a bar index`);
        assert.ok(s.dir === 1 || s.dir === -1, `${where}: dir is +1 or -1`);
        assert.ok(KINDS.has(s.kind), `${where}: kind is MKT, STOP or LIMIT`);
        assert.ok(Number.isFinite(s.risk) && s.risk > 0, `${where}: risk > 0`);
        if (s.kind !== 'MKT') assert.ok(Number.isFinite(s.px), `${where}: px of a pending order`);
        if (s.expireBars != null) assert.ok(Number.isInteger(s.expireBars) && s.expireBars > 0, `${where}: expireBars`);
        if (s.exitAtTs != null) assert.ok(Number.isFinite(s.exitAtTs), `${where}: exitAtTs`);
    }
}

function assertNoLookahead(strategy, params, bars, cuts, opts = {}) {
    assert.equal(typeof strategy.generate, 'function', 'strategy module exports generate()');
    const symbol = opts.symbol || bars.symbol || (Array.isArray(strategy.symbols) && strategy.symbols[0]) || 'EURUSD';
    const label = `${strategy.id || 'strategy'} ${JSON.stringify(params)}`;
    const full = normalise(strategy.generate(makeCtx(bars, symbol), params));
    checkContract(full, bars, label);
    for (const cut of cuts) {
        assert.ok(Number.isInteger(cut) && cut > 0 && cut <= bars.n, `cut ${cut} is within 1..${bars.n}`);
        const short = truncateBars(bars, cut);
        const part = normalise(strategy.generate(makeCtx(short, symbol), params));
        const want = full.filter((s) => s.i < cut);
        const got = part.filter((s) => s.i < cut);
        try {
            assert.deepEqual(got, want);
        } catch (err) {
            // Keep the diff of the default message and say which cut exposed the look-ahead.
            err.message = `${label}: signals before bar ${cut} change when the bars from ${cut} on are removed\n${err.message}`;
            throw err;
        }
    }
    return { signals: full.length, cuts: cuts.length };
}

module.exports = { assertNoLookahead, makeCtx };
