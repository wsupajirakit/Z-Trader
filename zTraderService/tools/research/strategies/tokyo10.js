'use strict';
// tokyo10 — Addendum B: the 10 minutes around the 09:55 Tokyo fix (Ito & Yamada 2017).
const U = require('./_util');
const TKY = 'Asia/Tokyo';
const grid = [];
for (const leg of ['pre', 'post']) for (const days of ['all', 'gotobi']) grid.push({ leg, days, primary: ['USDJPY'], holdout: [] });

module.exports = {
    id: 'tokyo10',
    family: 'time-of-day',
    title: 'Addendum B: USDJPY long 09:50-09:55, short 09:55-10:00 Tokyo',
    grid,
    exits: [{ id: 'time', sl: 4, tp: null }],
    refExit: 'time',
    symbols: null,
    key: (p) => `${p.leg}-${p.days}`,
    roleOf: U.roleOf,
    generate(ctx, p) {
        if (!U.roleOf(p, ctx.symbol)) return [];
        const { bars, time } = ctx;
        const { ts, n } = bars;
        const [d0, d1] = U.localDayRange(time, TKY, bars);
        const out = [];
        for (let dn = d0; dn <= d1; dn++) {
            if (!U.businessDay(time, dn) || (p.days === 'gotobi' && !U.gotobi(time, dn))) continue;
            const from = p.leg === 'pre' ? 9 * 60 + 50 : 9 * 60 + 55;
            const i = U.decisionAt(ts, n, time.localToUtc(TKY, dn, from), 5 * U.MIN_MS);
            if (i < 0) continue;
            const atr = U.atrBefore(ctx, i);
            if (!(atr > 0)) continue;
            out.push({ i, dir: p.leg === 'pre' ? 1 : -1, kind: 'MKT', risk: 0.1 * atr, exitAtTs: time.localToUtc(TKY, dn, from + 5) });
        }
        return out;
    },
};
