'use strict';
// Every strategy of the pre-registered plan, on 14 months of real broker bars: no signal may change
// when the bars after it are removed (assertNoLookahead) or replaced by other prices (perturbAfter).
// Cuts are placed right after decision bars, where look-ahead shows first.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const path = require('path');
const data = require('../lib/data');
const { assertNoLookahead, makeCtx } = require('./lookahead');
const { perturbAfter } = require('./helpers');

const FROM = Date.UTC(2023, 0, 1);
const TO = Date.UTC(2024, 2, 1);
const cacheBars = new Map();
function window(symbol) {
    if (!cacheBars.has(symbol)) {
        const all = data.loadBars(data.DATA_DIR, symbol, 'M5');
        let a = 0;
        while (a < all.n && all.ts[a] < FROM) a++;
        let b = a;
        while (b < all.n && all.ts[b] < TO) b++;
        const out = { n: b - a };
        for (const k of ['ts', 'o', 'h', 'l', 'c', 'v']) out[k] = all[k].slice(a, b);
        cacheBars.set(symbol, out);
    }
    return cacheBars.get(symbol);
}

const CASES = [
    ['clockx', 'EURUSD'], ['clockx', 'USDJPY'], ['clockx', 'XAUUSD'], ['clockx', 'US500'], ['clockx', 'BTCUSD'],
    ['mefade', 'EURUSD'], ['revasia', 'USDJPY'], ['wkgap', 'EURUSD'], ['orb5', 'US500'], ['orb5', 'DE40'],
    ['imom', 'US500'], ['imom', 'UK100'], ['idxrev', 'US500'], ['idxrev', 'JP225'], ['tom', 'US500'],
    ['asiamr', 'EURUSD'], ['rnd', 'EURUSD'], ['rnd', 'XAUUSD'], ['dtrend', 'XAUUSD'],
    ['posthoc', 'EURUSD'], ['posthocgap', 'EURUSD'],
    ['addb', 'AUDUSD'], ['addb', 'USDJPY'], ['addb', 'EURUSD'], ['tokyo10', 'USDJPY'], ['revup', 'USDJPY'],
    ['tsmom', 'EURUSD'], ['tsmom', 'XAUUSD'], ['tsmom', 'US500'], ['xsmom', 'USDJPY'], ['xsmom', 'EURUSD'],
];

for (const [id, symbol] of CASES) {
    test(`${id} on ${symbol}: no look-ahead (truncation and changed future prices)`, () => {
        const st = require(path.join(__dirname, '..', 'strategies', `${id}.js`));
        const bars = window(symbol);
        let checked = 0;
        for (const p of st.grid) {
            if (!st.roleOf(p, symbol)) continue;
            const sigs = st.generate(makeCtx(bars, symbol), p);
            if (!sigs.length) continue;
            const picks = [0, 0.2, 0.45, 0.7, 0.95].map((f) => sigs[Math.floor(f * (sigs.length - 1))]);
            const cuts = [...new Set(picks.flatMap((s) => [s.i + 1, s.i + 2]).filter((c) => c <= bars.n))];
            assertNoLookahead(st, p, bars, cuts, { symbol });
            for (const s of picks.slice(1, 4)) {
                const changed = perturbAfter(bars, s.i);
                const again = st.generate(makeCtx(changed, symbol), p).filter((x) => x.i <= s.i);
                const before = sigs.filter((x) => x.i <= s.i);
                assert.deepEqual(again, before, `${id} ${JSON.stringify(st.key(p))}: signals up to bar ${s.i} depend on later prices`);
            }
            checked++;
        }
        assert.ok(checked > 0, `${id} produced signals on ${symbol}`);
    });
}
