'use strict';
// The look-ahead helper itself: it must pass an honest strategy and catch each kind of peek that
// a strategy module can make through ctx (the next bar, the rest of the FX day, an unfinished slow
// bar), and it must reject signals that break the signal contract.

const test = require('node:test');
const assert = require('node:assert/strict');
const { utc, randomFxWeeks } = require('./helpers');
const { assertNoLookahead } = require('./lookahead');

const LON = 'Europe/London';
const MIN = 60000;

// One winter FX week, Sunday 7 January 2024 22:00Z to Friday 12 January 21:55Z (1440 bars).
const week = () => randomFxWeeks(21, utc(2024, 1, 7), 1);

function dayRowOf(days, i) {
    let d = 0;
    while (d + 1 < days.n && days.firstIdx[d + 1] <= i) d++;
    return d;
}

// Honest: decides on the bar that closes at 10:00 London with the day's open (known since the
// first bar of the day) and the ATR of closed bars.
const honest = {
    id: 'toy-honest',
    generate(ctx, p) {
        const { bars, days, time, feat } = ctx;
        const out = [];
        for (let i = 0; i < bars.n; i++) {
            if (time.localParts(p.zone, bars.ts[i] + 5 * MIN).min !== p.min) continue;
            const risk = feat.atrAt(bars, i, 14);
            if (!(risk > 0)) continue;
            const d = dayRowOf(days, i);
            out.push({ i, dir: bars.c[i] > days.o[d] ? 1 : -1, kind: 'STOP', px: bars.h[i] + risk, risk, expireBars: 6 });
        }
        return out;
    },
};

test('assertNoLookahead accepts a strategy that reads only bars up to i', () => {
    const bars = week();
    const cuts = [100, 288, 409, 410, 700, 1000, 1439];
    const res = assertNoLookahead(honest, { zone: LON, min: 600 }, bars, cuts);
    assert.ok(res.signals >= 4, `the honest strategy trades (${res.signals} signals)`);
});

test('assertNoLookahead catches a strategy that peeks at the next bar', () => {
    const peek = {
        id: 'toy-peek',
        generate(ctx) {
            const { bars } = ctx;
            const out = [];
            for (let i = 0; i + 1 < bars.n; i++) if (bars.c[i + 1] > bars.c[i] + 0.01) out.push({ i, dir: 1, kind: 'MKT', risk: 1 });
            return out;
        },
    };
    const bars = week();
    // Cuts right after a bar that the peek would see rising: the signal at cut - 1 exists only when
    // bar `cut` is visible.
    const cuts = [];
    for (let k = 200; k < bars.n && cuts.length < 3; k++) if (bars.c[k] > bars.c[k - 1] + 0.01) cuts.push(k);
    assert.equal(cuts.length, 3);
    assert.throws(() => assertNoLookahead(peek, {}, bars, cuts), assert.AssertionError);
});

test('assertNoLookahead catches a strategy that uses the final high of the current FX day', () => {
    const dayHigh = {
        id: 'toy-day-high',
        generate(ctx) {
            const { days } = ctx;
            const out = [];
            for (let d = 0; d < days.n; d++) {
                out.push({ i: days.firstIdx[d], dir: 1, kind: 'STOP', px: days.h[d], risk: days.h[d] - days.l[d], expireBars: 12 });
            }
            return out;
        },
    };
    const bars = week();
    // Two bars into Tuesday's FX day (it starts at Monday 22:00Z = index 288).
    assert.equal(bars.ts[288], utc(2024, 1, 8, 22, 0));
    assert.throws(() => assertNoLookahead(dayHigh, {}, bars, [291]), assert.AssertionError);
});

test('assertNoLookahead catches a strategy that uses an H1 bar before it has closed', () => {
    const slow = {
        id: 'toy-unfinished-h1',
        generate(ctx) {
            const { bars } = ctx;
            const h1 = ctx.agg(60);
            const out = [];
            let k = 0;
            for (let i = 0; i < bars.n; i++) {
                while (h1.lastIdx[k] < i) k++;
                if (new Date(bars.ts[i]).getUTCMinutes() === 30) out.push({ i, dir: 1, kind: 'MKT', risk: h1.c[k] });
            }
            return out;
        },
    };
    const bars = week();
    // Cut on a :35 bar (403 * 5 min after Sunday 22:00Z = Tuesday 07:35Z): the short run's last H1
    // bar ends with the 07:30 bar and closes at that bar's price, not at the 07:55 close.
    const cut = 403;
    assert.equal(bars.ts[cut], utc(2024, 1, 9, 7, 35));
    assert.throws(() => assertNoLookahead(slow, {}, bars, [cut]), assert.AssertionError);
});

test('assertNoLookahead rejects signals that break the contract (risk must be > 0)', () => {
    const zeroRisk = {
        id: 'toy-zero-risk',
        generate(ctx) {
            return [{ i: ctx.bars.n - 10, dir: 1, kind: 'MKT', risk: 0 }];
        },
    };
    assert.throws(() => assertNoLookahead(zeroRisk, {}, week(), [500]), assert.AssertionError);
});
