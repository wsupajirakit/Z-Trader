'use strict';
// Clock: buy (or sell) at a fixed local time every FX day and close at another fixed local time.
// There is no signal at all, so the result is the plain session drift after costs: the harness's
// smoke test, and the baseline any session rule has to beat.

const NEW_YORK = 'America/New_York';
const BAR_MS = 5 * 60_000; // the base bars are 5-minute bars

/** First instant at (or, with strict, after) `afterTs` whose local wall-clock minute is `minute`. */
function nextLocal(time, zone, afterTs, minute, strict) {
    const dn = time.localDay(zone, afterTs);
    let t = time.localToUtc(zone, dn, minute);
    if (strict ? t <= afterTs : t < afterTs) t = time.localToUtc(zone, dn + 1, minute);
    return t;
}

function hhmm(min) {
    return `${String(Math.floor(min / 60)).padStart(2, '0')}${String(min % 60).padStart(2, '0')}`;
}

const ZONE_NAME = { 'America/New_York': 'NewYork', 'Europe/London': 'London', 'Europe/Berlin': 'Berlin', 'Asia/Tokyo': 'Tokyo' };

module.exports = {
    id: 'clock',
    family: 'calendar',
    title: 'Fixed local entry and exit time, no signal (session drift after costs)',
    grid: [
        { zone: 'Europe/London', entryMin: 8 * 60, exitMin: 16 * 60, dir: 1 },
        { zone: 'Europe/London', entryMin: 8 * 60, exitMin: 16 * 60, dir: -1 },
        { zone: 'America/New_York', entryMin: 9 * 60 + 30, exitMin: 16 * 60, dir: 1 },
        { zone: 'America/New_York', entryMin: 9 * 60 + 30, exitMin: 16 * 60, dir: -1 },
        { zone: 'Asia/Tokyo', entryMin: 9 * 60, exitMin: 15 * 60, dir: 1 },
        { zone: 'Asia/Tokyo', entryMin: 9 * 60, exitMin: 15 * 60, dir: -1 },
        // held across the 17:00 New York rollover, so financing is charged
        { zone: 'America/New_York', entryMin: 16 * 60, exitMin: 9 * 60 + 30, dir: 1 },
        { zone: 'America/New_York', entryMin: 16 * 60, exitMin: 9 * 60 + 30, dir: -1 },
    ],
    exits: [
        { id: 'time', sl: 100, tp: null }, // a stop far away: the plain session return
        { id: 'sl1', sl: 1, tp: null },
    ],
    refExit: 'time',
    symbols: null,
    key(p) {
        return `${ZONE_NAME[p.zone] || p.zone}-${hhmm(p.entryMin)}-${hhmm(p.exitMin)}-${p.dir > 0 ? 'long' : 'short'}`;
    },
    generate(ctx, p) {
        const { bars, days, dayFeat, time } = ctx;
        const ts = bars.ts;
        const signals = [];
        for (let d = 0; d < days.n; d++) {
            const risk = dayFeat.atr14[d];
            if (!(risk > 0)) continue; // NaN while the 14-day history is short
            // the FX day starts at 17:00 New York on the date before the one it is named after
            const start = time.localToUtc(NEW_YORK, days.id[d] - 1, 17 * 60);
            const entryTs = nextLocal(time, p.zone, start, p.entryMin, false);
            const exitTs = nextLocal(time, p.zone, entryTs, p.exitMin, true);
            // decided at the close of the first bar that closes at or after the entry time, using
            // that bar only: whether a next bar exists is not known at the decision (look-ahead)
            let i = days.firstIdx[d];
            const last = days.lastIdx[d];
            while (i <= last && ts[i] + BAR_MS < entryTs) i++;
            if (i > last || ts[i] + BAR_MS >= exitTs) continue;
            signals.push({ i, dir: p.dir, kind: 'MKT', risk, exitAtTs: exitTs });
        }
        return signals;
    },
};
