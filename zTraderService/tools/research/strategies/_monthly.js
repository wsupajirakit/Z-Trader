'use strict';
// Month-end dates and prices shared by tsmom and xsmom (Addendum D of the plan).
const U = require('./_util');

const NY = 'America/New_York';
const DECIDE_MIN = 16 * 60 + 30; // 16:30 New York, before the 16:55 rollover window
const STALE_MS = 4 * U.DAY_MS;   // a price older than this at the asked instant does not count
// exit 10 minutes before the next month's decision: the runner holds one position per instrument,
// so an exit on the entry bar would skip every other month (a full round trip is paid each month)
const EXIT_EARLY_MS = 10 * U.MIN_MS;

/** last business day of the month that is `back` months before (y, m) — m is 1..12 */
function lastBusinessDay(time, y, m, back = 0) {
    let mm = m - back;
    let yy = y;
    while (mm < 1) { mm += 12; yy--; }
    while (mm > 12) { mm -= 12; yy++; }
    const next = mm === 12 ? `${yy + 1}-01-01` : `${yy}-${String(mm + 1).padStart(2, '0')}-01`;
    let dn = time.dayNumOf(next) - 1;
    while (!U.businessDay(time, dn)) dn--;
    return dn;
}

/** decision instants: 16:30 New York on the last business day of each month the bars cover */
function monthEnds(time, bars) {
    const [d0, d1] = U.localDayRange(time, NY, bars);
    const out = [];
    for (let dn = d0; dn <= d1; dn++) {
        if (!U.lastBusinessDayOfMonth(time, dn)) continue;
        const c = time.civil(dn);
        out.push({ dn, y: c.y, m: c.m, t: time.localToUtc(NY, dn, DECIDE_MIN) });
    }
    return out;
}

/** 16:30 New York on the last business day `back` months before the decision month (-1 = next) */
function instantBack(time, me, back) {
    return time.localToUtc(NY, lastBusinessDay(time, me.y, me.m, back), DECIDE_MIN);
}

/** close of the last bar closed by t, if it closed within STALE_MS of t; NaN otherwise */
function priceAt(bars, t) {
    const k = U.lastClosedBy(bars.ts, bars.n, t);
    return k >= 0 && t - bars.ts[k] <= STALE_MS ? bars.c[k] : NaN;
}

module.exports = { NY, DECIDE_MIN, EXIT_EARLY_MS, lastBusinessDay, monthEnds, instantBack, priceAt };
