'use strict';
// revasia — after an abnormal FX day, fade it in the next Asian session (plan "revasia";
// Caporale & Plastun 2021). Abnormal = open-to-close return outside mean +- k SD of the 20 days before.
const U = require('./_util');
const NY = 'America/New_York';
const PRIMARY = ['EURUSD', 'USDJPY', 'USDCAD', 'AUDUSD', 'EURJPY'];
const HOLDOUT = [...U.FX.filter((s) => !PRIMARY.includes(s)), 'XAUUSD', 'XAGUSD'];
const MIN_BARS = 100; // stub days (a few bars on a Sunday) carry no daily return

module.exports = {
    id: 'revasia',
    family: 'mean-reversion',
    title: 'Fade an abnormal FX day from 18:10 NY to 03:00 NY of the next day',
    grid: [1.5, 2, 2.5].map((k) => ({ k, primary: PRIMARY, holdout: HOLDOUT })),
    exits: [{ id: 'time', sl: 4, tp: null }, { id: 'sl1', sl: 1, tp: null }, { id: 'tp05', sl: 2, tp: 0.5 }],
    refExit: 'time',
    symbols: null,
    key: (p) => `k${p.k}`,
    roleOf: U.roleOf,
    generate(ctx, p) {
        if (!U.roleOf(p, ctx.symbol)) return [];
        const { bars, days, time, dayOf } = ctx;
        const { ts, n } = bars;
        const ret = new Float64Array(days.n).fill(NaN);
        for (let d = 0; d < days.n; d++) {
            if (days.lastIdx[d] - days.firstIdx[d] + 1 >= MIN_BARS) ret[d] = days.c[d] / days.o[d] - 1;
        }
        const out = [];
        for (let d = 1; d < days.n; d++) {
            let prev = d - 1;
            while (prev >= 0 && !Number.isFinite(ret[prev])) prev--;
            if (prev < 0) continue;
            const hist = [];
            for (let x = prev - 1; x >= 0 && hist.length < 20; x--) if (Number.isFinite(ret[x])) hist.push(ret[x]);
            if (hist.length < 20) continue;
            const mean = hist.reduce((a, b) => a + b, 0) / 20;
            const sd = Math.sqrt(hist.reduce((a, b) => a + (b - mean) ** 2, 0) / 19);
            const r = ret[prev];
            let dir = 0;
            if (r > mean + p.k * sd) dir = -1;
            else if (r < mean - p.k * sd) dir = 1;
            if (!dir) continue;
            const entryTs = time.localToUtc(NY, days.id[d] - 1, 18 * 60 + 10);
            const i = U.decisionAt(ts, n, entryTs);
            if (i < 0 || dayOf[i] !== d) continue;
            const atr = ctx.dayFeat.atr14[d];
            if (!(atr > 0)) continue;
            out.push({ i, dir, kind: 'MKT', risk: 0.25 * atr, exitAtTs: time.localToUtc(NY, days.id[d], 3 * 60) });
        }
        return out;
    },
};
