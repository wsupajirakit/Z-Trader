'use strict';
// imom — intraday momentum: the move from the previous close to 30 minutes after the open predicts
// the last half hour (plan "imom"; Gao, Han, Li & Zhou 2018; Baltussen et al. 2021).
const U = require('./_util');
const SESS = require('./_sessions');
const USE = ['US500', 'USTEC', 'US30', 'US2000', 'DE40', 'UK100'];

module.exports = {
    id: 'imom',
    family: 'momentum',
    title: 'At close - 30 min trade the sign of (open + 30 min) / previous close, exit at the close',
    grid: ['none', 'hivol'].map((gate) => ({ gate, primary: U.US_INDEX, holdout: ['DE40', 'UK100'] })),
    exits: [{ id: 'time', sl: 4, tp: null }, { id: 'sl1', sl: 1, tp: null }],
    refExit: 'time',
    symbols: null,
    key: (p) => p.gate,
    roleOf: U.roleOf,
    generate(ctx, p) {
        const s = SESS[ctx.symbol];
        if (!s || !USE.includes(ctx.symbol) || !U.roleOf(p, ctx.symbol)) return [];
        const { bars, time, dayOf } = ctx;
        const { ts, c, n } = bars;
        const priceAt = (t) => {
            const k = U.lastClosedBy(ts, n, t);
            return k >= 0 && t - (ts[k] + U.BAR_MS) <= 30 * U.MIN_MS ? c[k] : NaN;
        };
        const [d0, d1] = U.localDayRange(time, s.zone, bars);
        const out = [];
        let prevDay = -1;
        for (let dn = d0; dn <= d1; dn++) {
            if (!U.businessDay(time, dn)) continue;
            const pd = prevDay;
            prevDay = dn;
            if (pd < 0) continue;
            const prevClose = priceAt(time.localToUtc(s.zone, pd, s.close));
            const early = priceAt(time.localToUtc(s.zone, dn, s.open + 30));
            if (!(prevClose > 0 && early > 0)) continue;
            const dir = Math.sign(early / prevClose - 1);
            if (!dir) continue;
            const i = U.decisionAt(ts, n, time.localToUtc(s.zone, dn, s.close - 30), 10 * U.MIN_MS);
            if (i < 0) continue;
            if (p.gate === 'hivol' && !(ctx.dayFeat.volPct[dayOf[i]] >= 0.67)) continue;
            const atr = U.atrBefore(ctx, i);
            if (!(atr > 0)) continue;
            out.push({ i, dir, kind: 'MKT', risk: 0.1 * atr, exitAtTs: time.localToUtc(s.zone, dn, s.close) });
        }
        return out;
    },
};
