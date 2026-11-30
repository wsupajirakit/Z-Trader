'use strict';
// xsmom — cross-sectional currency momentum (Addendum D; Menkhoff, Sarno, Schmeling & Schrimpf,
// JFE 2012). The 7 USD majors read as foreign currency against USD; at each month end rank them by
// their L-month return, buy the top 2 currencies and sell the bottom 2 against USD for one month.
const U = require('./_util');
const M = require('./_monthly');
const data = require('../lib/data');

const PAIRS = U.USD_PAIRS; // EURUSD GBPUSD AUDUSD NZDUSD USDJPY USDCHF USDCAD
const cache = new Map();
/** bars of another pair; tests may install their own loader (to cut the future off) */
let loader = (sym) => data.loadBars(data.DATA_DIR, sym, 'M5');
function barsOf(sym) {
    if (!cache.has(sym)) cache.set(sym, loader(sym));
    return cache.get(sym);
}

/** L-month return of the foreign currency against USD, from prices closed by the decision */
function foreignReturn(time, sym, bars, me, L) {
    const now = M.priceAt(bars, me.t);
    const then = M.priceAt(bars, M.instantBack(time, me, L));
    if (!(now > 0 && then > 0)) return NaN;
    // xxxUSD: the pair is the foreign currency's price; USDxxx: its inverse
    return U.USD_SIGN[sym] < 0 ? now / then - 1 : then / now - 1;
}

module.exports = {
    id: 'xsmom',
    family: 'trend',
    title: 'Currency momentum: buy the 2 strongest, sell the 2 weakest of 7 currencies against USD, monthly',
    grid: [1, 3, 12].map((L) => ({ L, primary: PAIRS, holdout: [] })),
    exits: [{ id: 'time', sl: 3, tp: null }],
    refExit: 'time',
    symbols: PAIRS,
    key: (p) => `L${p.L}`,
    roleOf: U.roleOf,
    generate(ctx, p) {
        if (!U.roleOf(p, ctx.symbol)) return [];
        const { bars, time, symbol } = ctx;
        const { ts, n } = bars;
        const ends = M.monthEnds(time, bars);
        const out = [];
        for (const me of ends) {
            const i = U.decisionAt(ts, n, me.t);
            if (i < 0) continue;
            const ranked = [];
            for (const s of PAIRS) {
                const r = foreignReturn(time, s, s === symbol ? bars : barsOf(s), me, p.L);
                if (!Number.isFinite(r)) { ranked.length = 0; break; } // all 7 or no trade that month
                ranked.push({ s, r });
            }
            if (ranked.length !== PAIRS.length) continue;
            ranked.sort((a, b) => b.r - a.r || (a.s < b.s ? -1 : 1));
            const pos = ranked.findIndex((x) => x.s === symbol);
            const side = pos < 2 ? 1 : pos >= PAIRS.length - 2 ? -1 : 0; // +1 = buy the foreign currency
            if (!side) continue;
            const atr = U.atrBefore(ctx, i);
            if (!(atr > 0)) continue;
            // buying the foreign currency = buying xxxUSD, selling USDxxx
            out.push({ i, dir: side * -U.USD_SIGN[symbol], kind: 'MKT', risk: atr * Math.sqrt(21), exitAtTs: M.instantBack(time, me, -1) - M.EXIT_EARLY_MS });
        }
        return out;
    },
    setLoader(fn) { loader = fn; cache.clear(); },
};
