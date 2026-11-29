'use strict';
// mefade — month-end London 4 pm fix: fade the move into the fix (plan "mefade"; Ito & Yamada 2018).
const U = require('./_util');
const LON = 'Europe/London';

module.exports = {
    id: 'mefade',
    family: 'time-of-day',
    title: 'Last London business day: trade against the 15:50-16:00 move, 16:05 -> 16:20 London',
    grid: [{ name: 'me-fade', primary: ['AUDUSD', 'EURGBP', 'EURJPY', 'EURUSD', 'GBPUSD', 'USDCAD', 'USDCHF', 'USDJPY'], holdout: [] }],
    exits: [{ id: 'time', sl: 4, tp: null }, { id: 'sl1', sl: 1, tp: null }],
    refExit: 'time',
    symbols: null,
    key: (p) => p.name,
    roleOf: U.roleOf,
    generate(ctx, p) {
        if (!U.roleOf(p, ctx.symbol)) return [];
        const { bars, time } = ctx;
        const { ts, o, c, n } = bars;
        const [d0, d1] = U.localDayRange(time, LON, bars);
        const out = [];
        for (let dn = d0; dn <= d1; dn++) {
            if (!U.lastBusinessDayOfMonth(time, dn)) continue;
            const t1550 = time.localToUtc(LON, dn, 15 * 60 + 50);
            const k = U.firstClosingAtOrAfter(ts, n, t1550 + U.BAR_MS);
            if (k + 1 >= n || ts[k] !== t1550 || ts[k + 1] !== t1550 + U.BAR_MS) continue;
            const r = c[k + 1] / o[k] - 1; // 15:50 open -> 15:55 bar close (= the 16:00 price)
            if (!(Math.abs(r) > 0.0002)) continue;
            const i = U.decisionAt(ts, n, time.localToUtc(LON, dn, 16 * 60 + 5), 10 * U.MIN_MS);
            if (i < 0) continue;
            const atr = U.atrBefore(ctx, i);
            if (!(atr > 0)) continue;
            out.push({ i, dir: r > 0 ? -1 : 1, kind: 'MKT', risk: 0.1 * atr, exitAtTs: time.localToUtc(LON, dn, 16 * 60 + 20) });
        }
        return out;
    },
};
