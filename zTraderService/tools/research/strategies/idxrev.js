'use strict';
// idxrev — daily mean reversion on index CFDs, decided 5 minutes before the cash close
// (plan "idxrev"; Baltussen, van Bekkum & Da 2019; Pagonidis 2014; RSI(2) practitioner tests).
const U = require('./_util');
const SESS = require('./_sessions');

/** sessions so far at the decision time (close - 5 min): [{ dn, i, H, L, C }] using closed bars only */
function sessions(ctx, s) {
    const { bars, time } = ctx;
    const { ts, h, l, c, n } = bars;
    const [d0, d1] = U.localDayRange(time, s.zone, bars);
    const list = [];
    for (let dn = d0; dn <= d1; dn++) {
        if (!U.businessDay(time, dn)) continue;
        const tOpen = time.localToUtc(s.zone, dn, s.open);
        const tDec = time.localToUtc(s.zone, dn, s.close - 5);
        const last = U.lastClosedBy(ts, n, tDec);
        if (last < 0 || tDec - (ts[last] + U.BAR_MS) > 10 * U.MIN_MS) continue;
        let first = U.firstClosingAtOrAfter(ts, n, tOpen + U.BAR_MS);
        if (first > last || last - first < 5) continue;
        let H = -Infinity;
        let L = Infinity;
        for (let k = first; k <= last; k++) {
            if (h[k] > H) H = h[k];
            if (l[k] < L) L = l[k];
        }
        list.push({ dn, i: last, H, L, C: c[last], tDec });
    }
    return list;
}

module.exports = {
    id: 'idxrev',
    family: 'mean-reversion',
    title: 'Buy weak index sessions 5 minutes before the close (IBS, RSI(2), down day)',
    grid: ['ibs20', 'ibs10', 'rsi2', 'down1'].map((rule) => ({ rule, primary: U.US_INDEX, holdout: U.OTHER_INDEX })),
    exits: [{ id: 'time', sl: 3, tp: null }, { id: 'tp05', sl: 2, tp: 0.5 }],
    refExit: 'time',
    symbols: null,
    key: (p) => p.rule,
    roleOf: U.roleOf,
    generate(ctx, p) {
        const s = SESS[ctx.symbol];
        if (!s || !U.roleOf(p, ctx.symbol)) return [];
        const list = sessions(ctx, s);
        const out = [];
        let ag = NaN;
        let al = NaN;
        for (let k = 1; k < list.length; k++) {
            const x = list[k];
            const chg = x.C - list[k - 1].C;
            // Wilder RSI(2) on the session series, updated with this session's price
            if (k === 2) {
                const c1 = list[1].C - list[0].C;
                ag = (Math.max(c1, 0) + Math.max(chg, 0)) / 2;
                al = (Math.max(-c1, 0) + Math.max(-chg, 0)) / 2;
            } else if (k > 2) {
                ag = (ag + Math.max(chg, 0)) / 2;
                al = (al + Math.max(-chg, 0)) / 2;
            }
            let hold = 1;
            let go = false;
            if (p.rule === 'ibs20' || p.rule === 'ibs10') {
                if (x.H > x.L) go = (x.C - x.L) / (x.H - x.L) < (p.rule === 'ibs20' ? 0.2 : 0.1);
            } else if (p.rule === 'down1') {
                go = chg < 0;
            } else if (p.rule === 'rsi2' && k >= 200) {
                const rsi = al === 0 ? 100 : 100 - 100 / (1 + ag / al);
                let sma = 0;
                for (let q = k - 199; q <= k; q++) sma += list[q].C;
                go = rsi < 10 && x.C > sma / 200;
                hold = 5;
            }
            if (!go) continue;
            const atr = U.atrBefore(ctx, x.i);
            if (!(atr > 0)) continue;
            // the exit day comes from the calendar: whether later sessions exist is not known yet
            let exitDn = x.dn;
            for (let q = 0; q < hold; q++) exitDn = U.nextBusinessDay(ctx.time, exitDn);
            out.push({ i: x.i, dir: 1, kind: 'MKT', risk: atr, exitAtTs: ctx.time.localToUtc(s.zone, exitDn, s.close - 5) });
        }
        return out;
    },
    sessions,
};
