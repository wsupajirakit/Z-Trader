'use strict';
// tom — turn of the month (plan "tom"; turn-of-the-month literature, F-CAL-1).
const U = require('./_util');
const SESS = require('./_sessions');

module.exports = {
    id: 'tom',
    family: 'calendar',
    title: 'Long from the second-to-last to the third business day of the month, 5 minutes before the close',
    grid: [{ name: 'tom', primary: U.US_INDEX, holdout: ['DE40', 'UK100'] }],
    exits: [{ id: 'time', sl: 3, tp: null }],
    refExit: 'time',
    symbols: null,
    key: (p) => p.name,
    roleOf: U.roleOf,
    generate(ctx, p) {
        const s = SESS[ctx.symbol];
        if (!s || !U.roleOf(p, ctx.symbol)) return [];
        const { bars, time } = ctx;
        const { ts, n } = bars;
        const [d0, d1] = U.localDayRange(time, s.zone, bars);
        const out = [];
        for (let dn = d0; dn <= d1; dn++) {
            if (!U.businessDay(time, dn) || U.businessDaysLeftInMonth(time, dn) !== 1) continue;
            let x = dn + 1;
            while (!(U.businessDayOfMonth(time, x) === 3 && time.civil(x).m !== time.civil(dn).m)) x++;
            const i = U.decisionAt(ts, n, time.localToUtc(s.zone, dn, s.close - 5), 10 * U.MIN_MS);
            if (i < 0) continue;
            const atr = U.atrBefore(ctx, i);
            if (!(atr > 0)) continue;
            out.push({ i, dir: 1, kind: 'MKT', risk: atr, exitAtTs: time.localToUtc(s.zone, x, s.close - 5) });
        }
        return out;
    },
};
