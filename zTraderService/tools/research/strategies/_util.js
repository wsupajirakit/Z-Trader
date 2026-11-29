'use strict';
// Helpers shared by the strategy modules of the pre-registered plan (.local/research/hypotheses.md).
// Everything here uses only bars that have closed at the decision time.

const BAR_MS = 5 * 60_000;
const MIN_MS = 60_000;
const DAY_MS = 86_400_000;

/** first index k with ts[k] + BAR_MS >= t (the first bar that closes at or after t); n if none */
function firstClosingAtOrAfter(ts, n, t) {
    let lo = 0;
    let hi = n;
    while (lo < hi) {
        const mid = (lo + hi) >> 1;
        if (ts[mid] + BAR_MS >= t) hi = mid;
        else lo = mid + 1;
    }
    return lo;
}

/**
 * Decision bar for a wall-clock instant t: the first bar that closes at or after t, if it closes
 * within maxLag of t (otherwise the market was closed around t). -1 when there is none.
 */
function decisionAt(ts, n, t, maxLag = 30 * MIN_MS) {
    const k = firstClosingAtOrAfter(ts, n, t);
    if (k >= n) return -1;
    return ts[k] + BAR_MS - t <= maxLag ? k : -1;
}

/** index of the last bar that has closed by t (ts[k] + BAR_MS <= t); -1 if none */
function lastClosedBy(ts, n, t) {
    let lo = 0;
    let hi = n;
    while (lo < hi) {
        const mid = (lo + hi) >> 1;
        if (ts[mid] + BAR_MS <= t) lo = mid + 1;
        else hi = mid;
    }
    return lo - 1;
}

/** first instant after afterTs (strictly, or at it when !strict) whose local minute in zone is `minute` */
function nextLocal(time, zone, afterTs, minute, strict = true) {
    const dn = time.localDay(zone, afterTs);
    let t = time.localToUtc(zone, dn, minute);
    if (strict ? t <= afterTs : t < afterTs) t = time.localToUtc(zone, dn + 1, minute);
    return t;
}

/** local day numbers covered by the bars, in a zone */
function localDayRange(time, zone, bars) {
    return [time.localDay(zone, bars.ts[0]), time.localDay(zone, bars.ts[bars.n - 1])];
}

function isHoliday(time, dn) {
    const c = time.civil(dn);
    return (c.m === 1 && c.d === 1) || (c.m === 12 && c.d === 25);
}

/** Monday to Friday, not 1 January or 25 December (national holidays are not modelled) */
function businessDay(time, dn) {
    const w = time.dowOfDay(dn);
    return w >= 1 && w <= 5 && !isHoliday(time, dn);
}

function nextBusinessDay(time, dn) {
    let k = dn + 1;
    while (!businessDay(time, k)) k++;
    return k;
}

function lastBusinessDayOfMonth(time, dn) {
    return businessDay(time, dn) && time.civil(nextBusinessDay(time, dn)).m !== time.civil(dn).m;
}

/** n-th business day of the month of dn (1-based), or 0 when dn is not a business day */
function businessDayOfMonth(time, dn) {
    if (!businessDay(time, dn)) return 0;
    const c = time.civil(dn);
    let k = 0;
    for (let x = dn - (c.d - 1); x <= dn; x++) if (businessDay(time, x)) k++;
    return k;
}

/** business days left in the month after dn */
function businessDaysLeftInMonth(time, dn) {
    const m = time.civil(dn).m;
    let k = 0;
    for (let x = dn + 1; time.civil(x).m === m; x++) if (businessDay(time, x)) k++;
    return k;
}

/**
 * Gotobi (Tokyo settlement day): a business day whose date is a multiple of 5, or the last business
 * day before such a date that falls on a non-business day, or the last business day of the month.
 */
function gotobi(time, dn) {
    if (!businessDay(time, dn)) return false;
    if (time.civil(dn).d % 5 === 0) return true;
    for (let x = dn + 1; !businessDay(time, x); x++) if (time.civil(x).d % 5 === 0) return true;
    return lastBusinessDayOfMonth(time, dn);
}

/** +1 = buying the pair buys USD */
const USD_SIGN = { EURUSD: -1, GBPUSD: -1, AUDUSD: -1, NZDUSD: -1, USDJPY: 1, USDCHF: 1, USDCAD: 1 };
const USD_PAIRS = Object.keys(USD_SIGN);
const CROSSES = ['EURGBP', 'EURJPY', 'GBPJPY', 'AUDJPY', 'CADJPY', 'EURCHF', 'AUDNZD', 'EURAUD', 'GBPAUD'];
const FX = [...USD_PAIRS, ...CROSSES];
const US_INDEX = ['US500', 'USTEC', 'US30', 'US2000'];
const OTHER_INDEX = ['DE40', 'UK100', 'JP225', 'AUS200', 'HK50'];
const SEVEN_DAY = new Set(['BTCUSD', 'ETHUSD']);

/** daily ATR(14) of the days before the FX day of bar i (NaN while history is short) */
function atrBefore(ctx, i) {
    return ctx.dayFeat.atr14[ctx.dayOf[i]];
}

/** role of a symbol in a parameter set: 'primary', 'holdout' or null */
function roleOf(p, symbol) {
    if (p.primary && p.primary.includes(symbol)) return 'primary';
    if (p.holdout && p.holdout.includes(symbol)) return 'holdout';
    return null;
}

module.exports = {
    BAR_MS, MIN_MS, DAY_MS,
    firstClosingAtOrAfter, decisionAt, lastClosedBy, nextLocal, localDayRange,
    businessDay, nextBusinessDay, lastBusinessDayOfMonth, businessDayOfMonth, businessDaysLeftInMonth, gotobi,
    USD_SIGN, USD_PAIRS, CROSSES, FX, US_INDEX, OTHER_INDEX, SEVEN_DAY,
    atrBefore, roleOf,
};
