'use strict';
// asiamr — Asian-session band fade (plan "asiamr"; exploratory: the classic high-win-rate retail setup,
// with only practitioner claims behind it; regime gate from regime-evidence F15).
const U = require('./_util');
const NY = 'America/New_York';
const grid = [];
for (const k of [2, 2.5]) for (const gate of ['none', 'hivol']) grid.push({ k, gate, primary: U.USD_PAIRS, holdout: U.CROSSES });

module.exports = {
    id: 'asiamr',
    family: 'mean-reversion',
    title: '19:00-02:00 NY: fade a close k SD outside the 20-bar mean; target about the mean, flat by 03:00 NY',
    grid,
    exits: [
        { id: 'tp1', sl: 1, tp: 1, timeBars: 24 },
        { id: 'tp1s2', sl: 2, tp: 1, timeBars: 24 },
        { id: 'tp05', sl: 1, tp: 0.5, timeBars: 24 },
    ],
    refExit: 'tp1',
    symbols: null,
    key: (p) => `k${p.k}-${p.gate}`,
    roleOf: U.roleOf,
    generate(ctx, p) {
        if (!U.roleOf(p, ctx.symbol)) return [];
        const { bars, time, dayOf } = ctx;
        const { ts, c, n } = bars;
        const out = [];
        let sum = 0;
        let sum2 = 0;
        for (let i = 0; i < n; i++) {
            sum += c[i];
            sum2 += c[i] * c[i];
            if (i >= 20) {
                sum -= c[i - 20];
                sum2 -= c[i - 20] * c[i - 20];
            }
            if (i < 19) continue;
            if (ts[i] - ts[i - 19] > 19 * U.BAR_MS * 1.5) continue; // a gap inside the window
            const closeAt = ts[i] + U.BAR_MS;
            const m = time.localMin(NY, closeAt);
            if (!(m >= 19 * 60 || m < 2 * 60)) continue;
            const mean = sum / 20;
            const sd = Math.sqrt(Math.max(0, (sum2 - 20 * mean * mean) / 19));
            if (!(sd > 0)) continue;
            const dev = c[i] - mean;
            const dir = dev < -p.k * sd ? 1 : dev > p.k * sd ? -1 : 0;
            if (!dir) continue;
            if (p.gate === 'hivol' && !(ctx.dayFeat.volPct[dayOf[i]] >= 0.67)) continue;
            out.push({ i, dir, kind: 'MKT', risk: p.k * sd, exitAtTs: U.nextLocal(time, NY, closeAt, 3 * 60, true) });
        }
        return out;
    },
};
