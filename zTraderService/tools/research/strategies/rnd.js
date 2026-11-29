'use strict';
// rnd — round numbers (plan "rnd"; Osler 2000, 2003: take-profits cluster at round numbers, stops just
// beyond them). fade = rest a LIMIT at the level; break = a STOP one spread beyond it.
const U = require('./_util');
const LON = 'Europe/London';
const STEP = (s) => (s.endsWith('JPY') ? 1 : s === 'XAUUSD' ? 10 : 0.01);

module.exports = {
    id: 'rnd',
    family: 'round-numbers',
    title: 'London hours: fade or break the nearest round number when price is close to it',
    grid: ['fade', 'break'].map((mode) => ({ mode, primary: U.USD_PAIRS, holdout: ['XAUUSD'] })),
    exits: [{ id: 'tp1', sl: 1, tp: 1 }, { id: 'tp05', sl: 1, tp: 0.5 }],
    refExit: 'tp1',
    symbols: null,
    key: (p) => p.mode,
    roleOf: U.roleOf,
    generate(ctx, p) {
        if (!U.roleOf(p, ctx.symbol)) return [];
        const { bars, time, feat, cost } = ctx;
        const { ts, c, n } = bars;
        const step = STEP(ctx.symbol);
        const sp = cost.spread;
        const out = [];
        for (let i = 13; i < n; i++) {
            const closeAt = ts[i] + U.BAR_MS;
            const m = time.localMin(LON, closeAt);
            if (m < 7 * 60 || m >= 17 * 60) continue;
            if (!U.businessDay(time, time.localDay(LON, closeAt))) continue;
            const r = 3 * feat.atrAt(bars, i, 12);
            if (!(r > 0)) continue;
            const below = Math.floor(c[i] / step) * step;
            const above = below + step;
            const dBelow = c[i] - below;
            const dAbove = above - c[i];
            let s = null;
            if (dBelow > 0 && dBelow <= 0.25 * r && dBelow <= dAbove) {
                s = p.mode === 'fade' ? { dir: 1, kind: 'LIMIT', px: below } : { dir: -1, kind: 'STOP', px: below - sp };
            } else if (dAbove > 0 && dAbove <= 0.25 * r) {
                s = p.mode === 'fade' ? { dir: -1, kind: 'LIMIT', px: above } : { dir: 1, kind: 'STOP', px: above + sp };
            }
            if (s) out.push({ i, ...s, risk: r, expireBars: 12 });
        }
        return out;
    },
};
