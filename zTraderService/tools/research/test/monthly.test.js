'use strict';
// Addendum D (tsmom, xsmom): month-end calendar, the 2-long / 2-short book, and no look-ahead
// through the OTHER pairs that xsmom reads.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const data = require('../lib/data');
const time = require('../lib/time');
const U = require('../strategies/_util');
const M = require('../strategies/_monthly');
const xsmom = require('../strategies/xsmom');
const { makeCtx } = require('./lookahead');

const FROM = Date.UTC(2023, 0, 1);
const TO = Date.UTC(2024, 2, 1);
const full = new Map();
const fullBars = (s) => {
    if (!full.has(s)) full.set(s, data.loadBars(data.DATA_DIR, s, 'M5'));
    return full.get(s);
};
function slice(b, lo, hi) {
    let a = 0;
    while (a < b.n && b.ts[a] < lo) a++;
    let z = a;
    while (z < b.n && b.ts[z] < hi) z++;
    const out = { n: z - a };
    for (const k of ['ts', 'o', 'h', 'l', 'c', 'v']) out[k] = b[k].slice(a, z);
    return out;
}

test('last business day of a month, back or forward across years', () => {
    const d = (y, m, b) => time.isoDate(M.lastBusinessDay(time, y, m, b));
    assert.equal(d(2024, 1, 0), '2024-01-31');
    assert.equal(d(2024, 1, 1), '2023-12-29'); // 31 Dec 2023 is a Sunday
    assert.equal(d(2024, 1, 12), '2023-01-31');
    assert.equal(d(2024, 12, -1), '2025-01-31');
    assert.equal(d(2026, 5, 0), '2026-05-29'); // 31 May 2026 is a Sunday
});

test('xsmom buys 2 and sells 2 of the 7 currencies against USD each month', () => {
    xsmom.setLoader(fullBars);
    for (const p of xsmom.grid) {
        const book = new Map(); // decision time -> [foreign side]
        for (const s of U.USD_PAIRS) {
            const bars = slice(fullBars(s), FROM, TO);
            for (const sig of xsmom.generate(makeCtx(bars, s), p)) {
                const t = bars.ts[sig.i];
                if (!book.has(t)) book.set(t, []);
                book.get(t).push(sig.dir * -U.USD_SIGN[s]);
            }
        }
        assert.ok(book.size >= (p.L === 12 ? 2 : 10), `L${p.L}: ${book.size} month ends`); // the 14-month window leaves 2 for L12
        for (const [t, sides] of book) {
            assert.equal(sides.filter((x) => x === 1).length, 2, `L${p.L} ${new Date(t).toISOString()} longs`);
            assert.equal(sides.filter((x) => x === -1).length, 2, `L${p.L} ${new Date(t).toISOString()} shorts`);
        }
    }
});

test('xsmom: cutting the other pairs off after a decision changes nothing up to it', () => {
    const bars = slice(fullBars('USDJPY'), FROM, TO);
    for (const p of xsmom.grid) {
        xsmom.setLoader(fullBars);
        const sigs = xsmom.generate(makeCtx(bars, 'USDJPY'), p);
        assert.ok(sigs.length > 0);
        for (const s of sigs.slice(0, 6)) {
            const cut = bars.ts[s.i] + U.BAR_MS; // the decision bar has just closed
            xsmom.setLoader((sym) => slice(fullBars(sym), -Infinity, cut));
            const again = xsmom.generate(makeCtx(bars, 'USDJPY'), p).filter((x) => x.i <= s.i);
            assert.deepEqual(again, sigs.filter((x) => x.i <= s.i), `L${p.L}: other pairs after ${new Date(cut).toISOString()} leak in`);
        }
    }
    xsmom.setLoader(fullBars);
});
