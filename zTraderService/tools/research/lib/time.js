'use strict';
// Local time for the research harness. Every 5-minute bar of every instrument passes through
// these functions, so the zone offset is evaluated once per UTC date (Intl is slow) and kept in
// a typed array. Daylight-saving switches happen on Sundays before the FX market opens, so one
// offset per UTC date, taken at 12:00 UTC, is exact for every bar that matters.

const MIN_MS = 60000;
const HOUR_MS = 3600000;
const DAY_MS = 86400000;
const WEEK_MS = 7 * DAY_MS;
const NEW_YORK = 'America/New_York';

const ROLL_FROM = 16 * 60 + 55; // 16:55 New York
const ROLL_TO = 18 * 60 + 5;    // 18:05 New York (inclusive: the wider window is the costlier reading)
const FX_DAY_END = 17 * 60;     // 17:00 New York

// UTC day numbers kept in the typed-array cache: 1900-01-01 to about 2201. Outside that range
// the offset is still exact, only not cached.
const CACHE_FIRST = -25567;
const CACHE_LEN = 110000;
const UNSET = -32768;

const zones = new Map();

function zoneOf(zone) {
    let z = zones.get(zone);
    if (z === undefined) {
        z = {
            fmt: new Intl.DateTimeFormat('en-US', {
                timeZone: zone,
                hourCycle: 'h23',
                year: 'numeric', month: 'numeric', day: 'numeric',
                hour: 'numeric', minute: 'numeric', second: 'numeric',
            }),
            cache: new Int16Array(CACHE_LEN).fill(UNSET),
        };
        zones.set(zone, z);
    }
    return z;
}

function intlOffset(fmt, ms) {
    const parts = fmt.formatToParts(ms);
    let y = 0, mo = 1, d = 1, h = 0, mi = 0, s = 0;
    for (let k = 0; k < parts.length; k++) {
        const p = parts[k];
        switch (p.type) {
            case 'year': y = +p.value; break;
            case 'month': mo = +p.value; break;
            case 'day': d = +p.value; break;
            case 'hour': h = +p.value; break;
            case 'minute': mi = +p.value; break;
            case 'second': s = +p.value; break;
            default: break;
        }
    }
    return Math.round((Date.UTC(y, mo - 1, d, h, mi, s) - ms) / MIN_MS);
}

function cachedOffset(z, tsMs) {
    const day = Math.floor(tsMs / DAY_MS);
    const k = day - CACHE_FIRST;
    if (k >= 0 && k < CACHE_LEN) {
        let off = z.cache[k];
        if (off === UNSET) {
            off = intlOffset(z.fmt, day * DAY_MS + 12 * HOUR_MS);
            z.cache[k] = off;
        }
        return off;
    }
    return intlOffset(z.fmt, day * DAY_MS + 12 * HOUR_MS);
}

/** Minutes to add to UTC to get local time in an IANA zone (daylight saving included). */
function zoneOffsetMin(zone, tsMs) {
    return cachedOffset(zoneOf(zone), tsMs);
}

/** The same lookup bound to one zone, for loops over many bars (skips the zone-name lookup). */
function offsetFn(zone) {
    const z = zoneOf(zone);
    return (tsMs) => cachedOffset(z, tsMs);
}

/** Day of week of a day number (days since 1970-01-01, a Thursday): 0 = Sunday. */
function dowOfDay(dayNum) {
    return ((dayNum + 4) % 7 + 7) % 7;
}

/** Calendar date of a day number: { y, m (1 = January), d }. */
function civil(dayNum) {
    const dt = new Date(dayNum * DAY_MS);
    return { y: dt.getUTCFullYear(), m: dt.getUTCMonth() + 1, d: dt.getUTCDate() };
}

/** 'YYYY-MM-DD' of a day number. */
function isoDate(dayNum) {
    return new Date(dayNum * DAY_MS).toISOString().slice(0, 10);
}

/** Day number of a 'YYYY-MM-DD' string (UTC calendar). NaN when it does not parse. */
function dayNumOf(iso) {
    const ms = Date.parse(`${iso}T00:00:00Z`);
    return Number.isFinite(ms) ? Math.floor(ms / DAY_MS) : NaN;
}

/** Local calendar day number of an instant in a zone. */
function localDay(zone, tsMs) {
    return Math.floor((tsMs + zoneOffsetMin(zone, tsMs) * MIN_MS) / DAY_MS);
}

/** Minutes after local midnight (integer) of an instant in a zone. */
function localMin(zone, tsMs) {
    const lt = tsMs + zoneOffsetMin(zone, tsMs) * MIN_MS;
    return Math.floor((lt - Math.floor(lt / DAY_MS) * DAY_MS) / MIN_MS);
}

/** { y, m (1 = January), d, dow (0 = Sunday), min (minutes after local midnight) }. */
function localParts(zone, tsMs) {
    const lt = tsMs + zoneOffsetMin(zone, tsMs) * MIN_MS;
    const dn = Math.floor(lt / DAY_MS);
    const c = civil(dn);
    return { y: c.y, m: c.m, d: c.d, dow: dowOfDay(dn), min: Math.floor((lt - dn * DAY_MS) / MIN_MS) };
}

/**
 * UTC instant of local wall-clock time `minute` on local day `dayNum` in a zone. Two passes so a
 * day whose offset differs from the guess still lands on the right instant.
 */
function localToUtc(zone, dayNum, minute) {
    const wall = dayNum * DAY_MS + minute * MIN_MS;
    const t = wall - zoneOffsetMin(zone, wall) * MIN_MS;
    return wall - zoneOffsetMin(zone, t) * MIN_MS;
}

/**
 * FX trading day: 17:00 New York to 17:00 New York, numbered by the New York calendar date on
 * which it ENDS (days since 1970-01-01). A bar opening at 17:00 belongs to the next day.
 */
function fxDay(tsMs) {
    const lt = tsMs + zoneOffsetMin(NEW_YORK, tsMs) * MIN_MS;
    const dn = Math.floor(lt / DAY_MS);
    return (lt - dn * DAY_MS) >= FX_DAY_END * MIN_MS ? dn + 1 : dn;
}

/** Day of week of the date on which the FX day of tsMs ends (1 = Monday ... 5 = Friday). */
function fxDayDow(tsMs) {
    return dowOfDay(fxDay(tsMs));
}

/** True from 16:55 to 18:05 New York, both ends included (spreads widen around 17:00). */
function isRollover(tsMs) {
    const lt = tsMs + zoneOffsetMin(NEW_YORK, tsMs) * MIN_MS;
    const m = (lt - Math.floor(lt / DAY_MS) * DAY_MS) / MIN_MS;
    return m >= ROLL_FROM && m <= ROLL_TO;
}

module.exports = {
    MIN_MS, HOUR_MS, DAY_MS, WEEK_MS, NEW_YORK,
    zoneOffsetMin, offsetFn, localParts, localDay, localMin, localToUtc,
    fxDay, fxDayDow, isRollover,
    dowOfDay, civil, isoDate, dayNumOf,
};
