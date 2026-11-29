'use strict';
// orb5 — 5-minute opening-range breakout on index CFDs (plan "orb5"; Zarattini & Aziz 2023).
const U = require('./_util');
const SESS = require('./_sessions');

module.exports = {
    id: 'orb5',
    family: 'breakout',
    title: 'Trade the direction of the first 5-minute bar of the cash session, stop at its far end, flat at the close',
    grid: ['none', 'rvol'].map((gate) => ({ gate, primary: U.US_INDEX, holdout: U.OTHER_INDEX })),
    exits: [{ id: 'eod', sl: 1, tp: 10 }, { id: 'tp2', sl: 1, tp: 2 }, { id: 'tp05', sl: 1, tp: 0.5 }],
    refExit: 'eod',
    symbols: null,
    key: (p) => p.gate,
    roleOf: U.roleOf,
    generate(ctx, p) {
        const s = SESS[ctx.symbol];
        if (!s || !U.roleOf(p, ctx.symbol)) return [];
        const { bars, time } = ctx;
        const { ts, o, h, l, c, v, n } = bars;
        const [d0, d1] = U.localDayRange(time, s.zone, bars);
        const firstVol = [];
        const out = [];
        for (let dn = d0; dn <= d1; dn++) {
            if (!U.businessDay(time, dn)) continue;
            const tOpen = time.localToUtc(s.zone, dn, s.open);
            const k = U.firstClosingAtOrAfter(ts, n, tOpen + U.BAR_MS);
            if (k >= n || ts[k] !== tOpen) continue; // the opening bar must exist
            const prevVols = firstVol.slice(-14);
            firstVol.push(v[k]);
            const dir = Math.sign(c[k] - o[k]);
            if (!dir) continue;
            if (p.gate === 'rvol') {
                if (prevVols.length < 14) continue;
                const mean = prevVols.reduce((a, b) => a + b, 0) / 14;
                if (!(v[k] > 1.5 * mean)) continue;
            }
            const atr = U.atrBefore(ctx, k);
            if (!(atr > 0)) continue;
            const risk = Math.max(dir > 0 ? c[k] - l[k] : h[k] - c[k], 0.05 * atr);
            out.push({ i: k, dir, kind: 'MKT', risk, exitAtTs: time.localToUtc(s.zone, dn, s.close) });
        }
        return out;
    },
};
