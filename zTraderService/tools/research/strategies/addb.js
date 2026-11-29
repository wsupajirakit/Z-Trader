'use strict';
// addb — Addendum B of the plan: FOMC days, gotobi post-fix, month-end equity-hedge flow.
const U = require('./_util');
const SESS = require('./_sessions');
const data = require('../lib/data');

const NY = 'America/New_York';
const TKY = 'Asia/Tokyo';
const LON = 'Europe/London';
// statement days of the scheduled FOMC meetings (federalreserve.gov, opened 29 Nov 2026)
const FOMC = [
    '2018-01-31', '2018-03-21', '2018-05-02', '2018-06-13', '2018-08-01', '2018-09-26', '2018-11-08', '2018-12-19',
    '2019-01-30', '2019-03-20', '2019-05-01', '2019-06-19', '2019-07-31', '2019-09-18', '2019-10-30', '2019-12-11',
    '2020-01-29', '2020-04-29', '2020-06-10', '2020-07-29', '2020-09-16', '2020-11-05', '2020-12-16',
    '2021-01-27', '2021-03-17', '2021-04-28', '2021-06-16', '2021-07-28', '2021-09-22', '2021-11-03', '2021-12-15',
    '2022-01-26', '2022-03-16', '2022-05-04', '2022-06-15', '2022-07-27', '2022-09-21', '2022-11-02', '2022-12-14',
    '2023-02-01', '2023-03-22', '2023-05-03', '2023-06-14', '2023-07-26', '2023-09-20', '2023-11-01', '2023-12-13',
    '2024-01-31', '2024-03-20', '2024-05-01', '2024-06-12', '2024-07-31', '2024-09-18', '2024-11-07', '2024-12-18',
    '2025-01-29', '2025-03-19', '2025-05-07', '2025-06-18', '2025-07-30', '2025-09-17', '2025-10-29', '2025-12-10',
    '2026-01-28', '2026-03-18', '2026-04-29', '2026-06-17', '2026-07-29', '2026-09-16', '2026-10-28', '2026-12-09',
];
const HEDGE_INDEX = { EURUSD: 'DE40', GBPUSD: 'UK100', USDJPY: 'JP225', AUDUSD: 'AUS200' };

const idxCache = new Map();
function indexBars(sym) {
    if (!idxCache.has(sym)) idxCache.set(sym, data.loadBars(data.DATA_DIR, sym, 'M5'));
    return idxCache.get(sym);
}
/** close of the last bar that closed by t, if it closed within 12 hours of t */
function closeBy(bars, t) {
    const k = U.lastClosedBy(bars.ts, bars.n, t);
    return k >= 0 && t - bars.ts[k] < 12 * 3_600_000 ? bars.c[k] : NaN;
}

module.exports = {
    id: 'addb',
    family: 'calendar',
    title: 'Addendum B: FOMC days, gotobi post-fix, month-end equity-hedge flow',
    grid: [
        { name: 'fomc', primary: ['AUDUSD', 'NZDUSD'], holdout: ['EURUSD', 'GBPUSD', 'USDJPY', 'USDCHF', 'USDCAD'] },
        { name: 'gotobi-post', primary: ['USDJPY'], holdout: [] },
        { name: 'me-hedge', primary: ['EURUSD', 'GBPUSD', 'USDJPY', 'AUDUSD'], holdout: [] },
    ],
    exits: [{ id: 'time', sl: 4, tp: null }, { id: 'sl1', sl: 1, tp: null }],
    refExit: 'time',
    symbols: null,
    key: (p) => p.name,
    roleOf: U.roleOf,
    generate(ctx, p) {
        if (!U.roleOf(p, ctx.symbol)) return [];
        const { bars, time } = ctx;
        const { ts, c, n } = bars;
        const out = [];
        const push = (entryTs, exitTs, dir, riskAtr) => {
            const i = U.decisionAt(ts, n, entryTs);
            if (i < 0) return;
            const atr = U.atrBefore(ctx, i);
            if (atr > 0) out.push({ i, dir, kind: 'MKT', risk: riskAtr * atr, exitAtTs: exitTs });
        };
        if (p.name === 'fomc') {
            for (const iso of FOMC) {
                const dn = time.dayNumOf(iso);
                let prev = dn - 1;
                while (!U.businessDay(time, prev)) prev--;
                push(time.localToUtc(NY, prev, 16 * 60), time.localToUtc(NY, dn, 16 * 60), -U.USD_SIGN[ctx.symbol], 0.25);
            }
        } else if (p.name === 'gotobi-post') {
            const [d0, d1] = U.localDayRange(time, TKY, bars);
            for (let dn = d0; dn <= d1; dn++) {
                if (!U.gotobi(time, dn)) continue;
                const a = closeBy(bars, time.localToUtc(TKY, dn, 3 * 60));
                const b = closeBy(bars, time.localToUtc(TKY, dn, 9 * 60));
                if (!(b > a)) continue;
                push(time.localToUtc(TKY, dn, 9 * 60 + 55), time.localToUtc(TKY, dn, 12 * 60), -1, 0.25);
            }
        } else if (p.name === 'me-hedge') {
            const us = indexBars('US500');
            const foreign = indexBars(HEDGE_INDEX[ctx.symbol]);
            const [d0, d1] = U.localDayRange(time, LON, bars);
            for (let dn = d0; dn <= d1; dn++) {
                if (!U.lastBusinessDayOfMonth(time, dn)) continue;
                let first = dn;
                while (U.businessDayOfMonth(time, first) !== 1) first--;
                let secondLast = dn - 1;
                while (!U.businessDay(time, secondLast)) secondLast--;
                const t0 = time.localToUtc(LON, first, 16 * 60);
                const t1 = time.localToUtc(LON, secondLast, 16 * 60);
                const sig = (closeBy(us, t1) / closeBy(us, t0) - 1) - (closeBy(foreign, t1) / closeBy(foreign, t0) - 1);
                if (!Number.isFinite(sig) || Math.abs(sig) <= 0.02) continue;
                // US stocks ahead -> foreign holders re-hedge by selling USD into the fix
                const dir = (sig > 0 ? -1 : 1) * U.USD_SIGN[ctx.symbol];
                push(time.localToUtc(LON, dn, 15 * 60), time.localToUtc(LON, dn, 16 * 60), dir, 0.1);
            }
        }
        return out;
    },
    FOMC,
};
