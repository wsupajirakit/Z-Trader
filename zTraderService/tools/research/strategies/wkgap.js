'use strict';
// wkgap — fade a large weekend gap (plan "wkgap"; Dao, McGroarty & Urquhart 2016).
const U = require('./_util');
const NY = 'America/New_York';
const grid = [];
for (const k of [0.25, 0.5]) for (const hold of ['mon', 'fri']) grid.push({ k, hold, primary: U.USD_PAIRS, holdout: ['XAUUSD', ...U.CROSSES] });

module.exports = {
    id: 'wkgap',
    family: 'mean-reversion',
    title: 'Sunday 18:10 NY: trade against a gap larger than k x ATR, exit Monday or Friday 16:55 NY',
    grid,
    exits: [{ id: 'time', sl: 3, tp: null }, { id: 'fill', sl: 1.5, tp: 1 }],
    refExit: 'time',
    symbols: null,
    key: (p) => `k${p.k}-${p.hold}`,
    roleOf: U.roleOf,
    generate(ctx, p) {
        if (!U.roleOf(p, ctx.symbol)) return [];
        const { bars, days, time, dayOf } = ctx;
        const { ts, c, n } = bars;
        const out = [];
        for (let d = 1; d < days.n; d++) {
            if (days.dow[d] !== 1) continue; // the Monday FX day opens on Sunday evening
            const f = days.firstIdx[d];
            if (f < 1 || ts[f] - ts[f - 1] < 24 * 3_600_000) continue; // not after a weekend close
            const fridayClose = c[f - 1];
            const i = U.decisionAt(ts, n, time.localToUtc(NY, days.id[d] - 1, 18 * 60 + 10));
            if (i < 0 || dayOf[i] !== d) continue;
            const atr = ctx.dayFeat.atr14[d];
            if (!(atr > 0)) continue;
            const gap = c[i] - fridayClose;
            if (!(Math.abs(gap) > p.k * atr)) continue;
            const exitDay = p.hold === 'mon' ? days.id[d] : days.id[d] + 4;
            out.push({ i, dir: gap > 0 ? -1 : 1, kind: 'MKT', risk: Math.max(Math.abs(gap), 0.1 * atr), exitAtTs: time.localToUtc(NY, exitDay, 16 * 60 + 55) });
        }
        return out;
    },
};
