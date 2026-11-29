'use strict';
// clockx — time-of-day flows from the literature (plan: .local/research/hypotheses.md, "clockx").
// No price signal: enter at a fixed local time, exit at another, in the direction the evidence gives
// for each instrument. Risk (1R) = 0.25 x daily ATR(14) of the days before.

const U = require('./_util');

const LON = 'Europe/London';
const NY = 'America/New_York';
const TKY = 'Asia/Tokyo';
const FRA = 'Europe/Berlin';
const UTC = 'UTC';
const hm = (h, m = 0) => h * 60 + m;

const longUsd = (sign) => Object.fromEntries(U.USD_PAIRS.map((s) => [s, sign * U.USD_SIGN[s]]));

const GRID = [
    { name: 'eu-hours', zone: LON, entryMin: hm(8), exitZone: LON, exitMin: hm(16),
        dirs: { EURUSD: -1, GBPUSD: -1, USDCHF: 1 }, primary: ['EURUSD', 'GBPUSD', 'USDCHF'], holdout: [] },
    { name: 'tokyo-hours', zone: TKY, entryMin: hm(9), exitZone: TKY, exitMin: hm(15),
        dirs: { USDJPY: 1, EURJPY: 1, GBPJPY: 1 }, primary: ['USDJPY'], holdout: ['EURJPY', 'GBPJPY'] },
    { name: 'pre-tokyo', zone: NY, entryMin: hm(18, 10), exitZone: TKY, exitMin: hm(9, 55), anchor: 'exit',
        dirs: longUsd(1), primary: U.USD_PAIRS, holdout: [] },
    { name: 'post-tokyo', zone: TKY, entryMin: hm(9, 55), exitZone: NY, exitMin: hm(2),
        dirs: longUsd(-1), primary: U.USD_PAIRS, holdout: [] },
    { name: 'pre-ecb', zone: NY, entryMin: hm(2), exitZone: FRA, exitMin: hm(14, 15),
        dirs: longUsd(1), primary: U.USD_PAIRS, holdout: [] },
    { name: 'post-london', zone: LON, entryMin: hm(16), exitZone: NY, exitMin: hm(16, 55),
        dirs: longUsd(-1), primary: U.USD_PAIRS, holdout: [] },
    { name: 'gotobi', zone: TKY, entryMin: hm(3), exitZone: TKY, exitMin: hm(9, 55), days: 'gotobi',
        dirs: { USDJPY: 1 }, primary: ['USDJPY'], holdout: [] },
    { name: 'gotobi-30', zone: TKY, entryMin: hm(9, 25), exitZone: TKY, exitMin: hm(9, 55), days: 'gotobi',
        dirs: { USDJPY: 1 }, primary: ['USDJPY'], holdout: [] },
    { name: 'gold-overnight', zone: LON, entryMin: hm(15), exitZone: LON, exitMin: hm(10, 30),
        dirs: { XAUUSD: 1, XAGUSD: 1 }, primary: ['XAUUSD'], holdout: ['XAGUSD'] },
    { name: 'gold-day', zone: LON, entryMin: hm(10, 30), exitZone: LON, exitMin: hm(15),
        dirs: { XAUUSD: -1, XAGUSD: -1 }, primary: ['XAUUSD'], holdout: ['XAGUSD'] },
    { name: 'btc-hour', zone: UTC, entryMin: hm(21), exitZone: UTC, exitMin: hm(23), days: 'every',
        dirs: { BTCUSD: 1, ETHUSD: 1 }, primary: ['BTCUSD'], holdout: ['ETHUSD'] },
    { name: 'idx-overnight', zone: NY, entryMin: hm(16), exitZone: NY, exitMin: hm(9, 30),
        dirs: { US500: 1, USTEC: 1, US30: 1, US2000: 1 }, primary: U.US_INDEX, holdout: [] },
    { name: 'idx-day', zone: NY, entryMin: hm(9, 30), exitZone: NY, exitMin: hm(16),
        dirs: { US500: 1, USTEC: 1, US30: 1, US2000: 1 }, primary: U.US_INDEX, holdout: [] },
];

module.exports = {
    id: 'clockx',
    family: 'time-of-day',
    title: 'Fixed local entry and exit times in the direction the literature gives (session and fix flows)',
    grid: GRID,
    exits: [
        { id: 'time', sl: 4, tp: null },
        { id: 'sl1', sl: 1, tp: null },
    ],
    refExit: 'time',
    symbols: null,
    key: (p) => p.name,
    roleOf: U.roleOf,
    generate(ctx, p) {
        const dir = p.dirs[ctx.symbol];
        if (!dir || !U.roleOf(p, ctx.symbol)) return [];
        const { bars, time } = ctx;
        const { ts, n } = bars;
        // the day being traded is the day of the event: the exit (a fix) for anchor 'exit', else the entry
        const dayZone = p.anchor === 'exit' ? p.exitZone : p.zone;
        const [d0, d1] = U.localDayRange(time, dayZone, bars);
        const signals = [];
        for (let dn = d0; dn <= d1; dn++) {
            if (p.days !== 'every' && !U.businessDay(time, dn)) continue;
            if (p.days === 'gotobi' && !U.gotobi(time, dn)) continue;
            let entryTs;
            let exitTs;
            if (p.anchor === 'exit') {
                exitTs = time.localToUtc(p.exitZone, dn, p.exitMin);
                entryTs = U.nextLocal(time, p.zone, exitTs - U.DAY_MS, p.entryMin, true); // the last entry time before the fix
                if (entryTs >= exitTs) continue;
            } else {
                entryTs = time.localToUtc(p.zone, dn, p.entryMin);
                exitTs = U.nextLocal(time, p.exitZone, entryTs, p.exitMin, true);
            }
            if (exitTs - entryTs > 26 * 3_600_000) continue;
            // an exit on a weekend or holiday would hold the position until the market reopens
            if (p.days !== 'every' && !U.businessDay(time, time.localDay(p.exitZone, exitTs))) continue;
            const i = U.decisionAt(ts, n, entryTs);
            if (i < 0) continue;
            const atr = U.atrBefore(ctx, i);
            if (!(atr > 0)) continue;
            signals.push({ i, dir, kind: 'MKT', risk: 0.25 * atr, exitAtTs: exitTs });
        }
        return signals;
    },
};
