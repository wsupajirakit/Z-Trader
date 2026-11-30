'use strict';
// tsmom — time-series momentum, monthly (Addendum D; Moskowitz, Ooi & Pedersen, JFE 2012;
// Hurst, Ooi & Pedersen 2017). At 16:30 New York on the last business day of each month: the sign
// of the instrument's own L-month return; hold to the same instant at the end of the next month.
const U = require('./_util');
const M = require('./_monthly');
const { COSTS } = require('../lib/costs');

const ALL = Object.keys(COSTS);

module.exports = {
    id: 'tsmom',
    family: 'trend',
    title: 'Time-series momentum: sign of the L-month return at month end, hold one month',
    grid: [1, 3, 12].map((L) => ({ L, primary: ALL, holdout: [] })),
    exits: [{ id: 'time', sl: 3, tp: null }],
    refExit: 'time',
    symbols: null,
    key: (p) => `L${p.L}`,
    roleOf: U.roleOf,
    generate(ctx, p) {
        if (!U.roleOf(p, ctx.symbol)) return [];
        const { bars, time } = ctx;
        const { ts, n } = bars;
        const ends = M.monthEnds(time, bars);
        const out = [];
        for (const me of ends) {
            const i = U.decisionAt(ts, n, me.t);
            if (i < 0) continue;
            const now = M.priceAt(bars, me.t);
            const then = M.priceAt(bars, M.instantBack(time, me, p.L));
            if (!(now > 0 && then > 0) || now === then) continue;
            const atr = U.atrBefore(ctx, i);
            if (!(atr > 0)) continue;
            out.push({ i, dir: now > then ? 1 : -1, kind: 'MKT', risk: atr * Math.sqrt(21), exitAtTs: M.instantBack(time, me, -1) - M.EXIT_EARLY_MS });
        }
        return out;
    },
};
