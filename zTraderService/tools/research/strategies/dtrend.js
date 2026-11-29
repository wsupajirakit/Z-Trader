'use strict';
// dtrend — daily channel breakout as a position-mode candidate (plan "dtrend"; time-series momentum,
// Moskowitz, Ooi & Pedersen 2012; Burnside et al. 2011).
const U = require('./_util');
const NY = 'America/New_York';
const PRIMARY = ['EURUSD', 'GBPUSD', 'USDJPY', 'XAUUSD', 'AUDUSD', 'NZDUSD', 'USDCAD', 'USDCHF', 'EURGBP', 'EURJPY', 'GBPJPY'];
const HOLDOUT = ['AUDJPY', 'CADJPY', 'EURCHF', 'AUDNZD', 'EURAUD', 'GBPAUD', 'XAGUSD', 'XTIUSD', 'XBRUSD',
    'US500', 'USTEC', 'US30', 'US2000', 'DE40', 'UK100', 'JP225', 'AUS200', 'HK50', 'BTCUSD', 'ETHUSD'];
const DAY_BARS = 288;

module.exports = {
    id: 'dtrend',
    family: 'trend',
    title: 'Close beyond the L-day closing channel: enter at 18:10 NY next day, stop 2 ATR, trail or 20 days',
    grid: [20, 55, 100].map((L) => ({ L, primary: PRIMARY, holdout: HOLDOUT })),
    exits: [
        { id: 'trail', sl: 1, tp: null, trail: { from: 1, dist: 1.5, step: 0.25 }, timeBars: 40 * DAY_BARS },
        { id: 'time20', sl: 1, tp: null, timeBars: 20 * DAY_BARS },
    ],
    refExit: 'trail',
    symbols: null,
    key: (p) => `L${p.L}`,
    roleOf: U.roleOf,
    generate(ctx, p) {
        if (!U.roleOf(p, ctx.symbol)) return [];
        const { bars, days, time, dayOf } = ctx;
        const { ts, n } = bars;
        const full = (d) => days.lastIdx[d] - days.firstIdx[d] + 1 >= 100;
        const out = [];
        for (let d = p.L + 2; d < days.n; d++) {
            const prev = d - 1;
            if (!full(prev)) continue;
            let hi = -Infinity;
            let lo = Infinity;
            for (let x = prev - p.L; x < prev; x++) {
                if (!full(x)) continue;
                if (days.c[x] > hi) hi = days.c[x];
                if (days.c[x] < lo) lo = days.c[x];
            }
            const dir = days.c[prev] > hi ? 1 : days.c[prev] < lo ? -1 : 0;
            if (!dir) continue;
            const i = U.decisionAt(ts, n, time.localToUtc(NY, days.id[d] - 1, 18 * 60 + 10), 60 * U.MIN_MS);
            if (i < 0 || dayOf[i] !== d) continue;
            const atr = ctx.dayFeat.atr14[d];
            if (!(atr > 0)) continue;
            out.push({ i, dir, kind: 'MKT', risk: 2 * atr });
        }
        return out;
    },
};
