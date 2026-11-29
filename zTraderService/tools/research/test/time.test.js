'use strict';
// lib/time.js: zone offsets with daylight saving, local calendar parts, FX trading-day ids
// (17:00 New York to 17:00 New York) and the rollover window. Every expected offset below comes
// from the switch dates worked out in the comments (US: second Sunday of March, first Sunday of
// November; EU: last Sunday of March and of October).

const test = require('node:test');
const assert = require('node:assert/strict');
const { utc, MIN } = require('./helpers');
const time = require('../lib/time');

const NY = 'America/New_York';
const LON = 'Europe/London';
const BER = 'Europe/Berlin';
const TYO = 'Asia/Tokyo';
const ZONES = [NY, LON, BER, TYO];

// Winter: New York -300, London 0, Berlin +60. Summer: -240, +60, +120. Tokyo is +540 all year.
function checkOffsets(cases) {
    for (const [label, ts, want] of cases) {
        assert.deepEqual(ZONES.map((z) => time.zoneOffsetMin(z, ts)), want, label);
    }
}

function parts(zone, ts) {
    const p = time.localParts(zone, ts);
    return { y: p.y, m: p.m, d: p.d, dow: p.dow, min: p.min };
}

test('zoneOffsetMin 2019: US switches on 10 Mar and 3 Nov, EU on 31 Mar and 27 Oct', () => {
    // 2019-03-01 was a Friday: March Sundays 3, 10, 17, 24, 31 -> US 10 Mar, EU 31 Mar.
    // 2019-10-01 was a Tuesday: October Sundays 6, 13, 20, 27 -> EU 27 Oct.
    // 2019-11-01 was a Friday: first November Sunday 3 Nov -> US 3 Nov.
    checkOffsets([
        ['Fri 8 Mar 12:00Z: all on winter time', utc(2019, 3, 8, 12), [-300, 0, 60, 540]],
        ['Sun 10 Mar 22:00Z (18:00 NY, after the FX open): NY on summer time', utc(2019, 3, 10, 22), [-240, 0, 60, 540]],
        ['Mon 11 Mar 12:00Z: only NY on summer time', utc(2019, 3, 11, 12), [-240, 0, 60, 540]],
        ['Fri 29 Mar 12:00Z: EU still on winter time', utc(2019, 3, 29, 12), [-240, 0, 60, 540]],
        ['Sun 31 Mar 22:00Z: EU on summer time', utc(2019, 3, 31, 22), [-240, 60, 120, 540]],
        ['Mon 1 Apr 12:00Z: all on summer time', utc(2019, 4, 1, 12), [-240, 60, 120, 540]],
        ['Fri 25 Oct 12:00Z: all on summer time', utc(2019, 10, 25, 12), [-240, 60, 120, 540]],
        ['Sun 27 Oct 22:00Z: EU back on winter time', utc(2019, 10, 27, 22), [-240, 0, 60, 540]],
        ['Mon 28 Oct 12:00Z: NY still on summer time', utc(2019, 10, 28, 12), [-240, 0, 60, 540]],
        ['Fri 1 Nov 12:00Z: NY still on summer time', utc(2019, 11, 1, 12), [-240, 0, 60, 540]],
        ['Sun 3 Nov 22:00Z (17:00 NY): NY back on winter time', utc(2019, 11, 3, 22), [-300, 0, 60, 540]],
        ['Mon 4 Nov 12:00Z: all on winter time', utc(2019, 11, 4, 12), [-300, 0, 60, 540]],
    ]);
});

test('zoneOffsetMin 2023: US switches on 12 Mar and 5 Nov, EU on 26 Mar and 29 Oct', () => {
    // 2023-03-01 was a Wednesday: March Sundays 5, 12, 19, 26 -> US 12 Mar, EU 26 Mar.
    // 2023-10-01 was a Sunday: October Sundays 1, 8, 15, 22, 29 -> EU 29 Oct.
    // 2023-11-01 was a Wednesday: first November Sunday 5 Nov -> US 5 Nov.
    checkOffsets([
        ['Fri 10 Mar 12:00Z: all on winter time', utc(2023, 3, 10, 12), [-300, 0, 60, 540]],
        ['Sun 12 Mar 22:00Z: NY on summer time', utc(2023, 3, 12, 22), [-240, 0, 60, 540]],
        ['Mon 13 Mar 12:00Z: only NY on summer time', utc(2023, 3, 13, 12), [-240, 0, 60, 540]],
        ['Fri 24 Mar 12:00Z: EU still on winter time', utc(2023, 3, 24, 12), [-240, 0, 60, 540]],
        ['Sun 26 Mar 22:00Z: EU on summer time', utc(2023, 3, 26, 22), [-240, 60, 120, 540]],
        ['Mon 27 Mar 12:00Z: all on summer time', utc(2023, 3, 27, 12), [-240, 60, 120, 540]],
        ['Fri 27 Oct 12:00Z: all on summer time', utc(2023, 10, 27, 12), [-240, 60, 120, 540]],
        ['Sun 29 Oct 22:00Z: EU back on winter time', utc(2023, 10, 29, 22), [-240, 0, 60, 540]],
        ['Mon 30 Oct 12:00Z: NY still on summer time', utc(2023, 10, 30, 12), [-240, 0, 60, 540]],
        ['Fri 3 Nov 12:00Z: NY still on summer time', utc(2023, 11, 3, 12), [-240, 0, 60, 540]],
        ['Sun 5 Nov 22:00Z: NY back on winter time', utc(2023, 11, 5, 22), [-300, 0, 60, 540]],
        ['Mon 6 Nov 12:00Z: all on winter time', utc(2023, 11, 6, 12), [-300, 0, 60, 540]],
    ]);
});

test('zoneOffsetMin 2026: US switches on 8 Mar and 1 Nov, EU on 29 Mar and 25 Oct', () => {
    // 2026-03-01 is a Sunday: March Sundays 1, 8, 15, 22, 29 -> US 8 Mar, EU 29 Mar.
    // 2026-10-01 is a Thursday: October Sundays 4, 11, 18, 25 -> EU 25 Oct.
    // 2026-11-01 is a Sunday -> US 1 Nov.
    checkOffsets([
        ['Fri 6 Mar 12:00Z: all on winter time', utc(2026, 3, 6, 12), [-300, 0, 60, 540]],
        ['Sun 8 Mar 22:00Z: NY on summer time', utc(2026, 3, 8, 22), [-240, 0, 60, 540]],
        ['Mon 9 Mar 12:00Z: only NY on summer time', utc(2026, 3, 9, 12), [-240, 0, 60, 540]],
        ['Fri 27 Mar 12:00Z: EU still on winter time', utc(2026, 3, 27, 12), [-240, 0, 60, 540]],
        ['Sun 29 Mar 22:00Z: EU on summer time', utc(2026, 3, 29, 22), [-240, 60, 120, 540]],
        ['Mon 30 Mar 12:00Z: all on summer time', utc(2026, 3, 30, 12), [-240, 60, 120, 540]],
        ['Fri 23 Oct 12:00Z: all on summer time', utc(2026, 10, 23, 12), [-240, 60, 120, 540]],
        ['Sun 25 Oct 22:00Z: EU back on winter time', utc(2026, 10, 25, 22), [-240, 0, 60, 540]],
        ['Mon 26 Oct 12:00Z: NY still on summer time', utc(2026, 10, 26, 12), [-240, 0, 60, 540]],
        ['Fri 30 Oct 12:00Z: NY still on summer time', utc(2026, 10, 30, 12), [-240, 0, 60, 540]],
        ['Sun 1 Nov 22:00Z (17:00 NY): NY back on winter time', utc(2026, 11, 1, 22), [-300, 0, 60, 540]],
        ['Mon 2 Nov 12:00Z: all on winter time', utc(2026, 11, 2, 12), [-300, 0, 60, 540]],
    ]);
});

test('localParts: New York 16:55 is minute 1015 in winter (UTC-5) and in summer (UTC-4)', () => {
    // 21:55Z - 5 h = 16:55 EST, Tuesday 9 Jan 2024; 20:55Z - 4 h = 16:55 EDT, Tuesday 9 Jul 2024.
    // 16 * 60 + 55 = 1015. m is the calendar month 1-12.
    assert.deepEqual(parts(NY, utc(2024, 1, 9, 21, 55)), { y: 2024, m: 1, d: 9, dow: 2, min: 1015 });
    assert.deepEqual(parts(NY, utc(2024, 7, 9, 20, 55)), { y: 2024, m: 7, d: 9, dow: 2, min: 1015 });
});

test('localParts: the local date can be the day before or after the UTC date', () => {
    // 2024-01-10 03:00Z - 5 h = 22:00 Tuesday 9 Jan in New York: minute 22 * 60 = 1320.
    assert.deepEqual(parts(NY, utc(2024, 1, 10, 3, 0)), { y: 2024, m: 1, d: 9, dow: 2, min: 1320 });
    // 2024-01-09 16:00Z + 9 h = 01:00 Wednesday 10 Jan in Tokyo: minute 60.
    assert.deepEqual(parts(TYO, utc(2024, 1, 9, 16, 0)), { y: 2024, m: 1, d: 10, dow: 3, min: 60 });
    // 2023-06-30 23:30Z + 1 h (BST) = 00:30 Saturday 1 Jul in London: minute 30.
    assert.deepEqual(parts(LON, utc(2023, 6, 30, 23, 30)), { y: 2023, m: 7, d: 1, dow: 6, min: 30 });
    // 2023-12-31 23:30Z + 1 h (CET) = 00:30 Monday 1 Jan 2024 in Berlin: minute 30.
    assert.deepEqual(parts(BER, utc(2023, 12, 31, 23, 30)), { y: 2024, m: 1, d: 1, dow: 1, min: 30 });
});

test('localParts on and between switch dates (US 2019 spring, EU 2026 autumn, Berlin summer)', () => {
    // Sunday 10 Mar 2019 22:00Z - 4 h (EDT already) = 18:00 Sunday: minute 1080, dow 0.
    assert.deepEqual(parts(NY, utc(2019, 3, 10, 22, 0)), { y: 2019, m: 3, d: 10, dow: 0, min: 1080 });
    // Monday 26 Oct 2026 08:00Z: London is back on GMT (08:00 = 480), New York still on EDT
    // (04:00 = 240): one of the weeks when the London-New York gap is 4 hours, not 5.
    assert.deepEqual(parts(LON, utc(2026, 10, 26, 8, 0)), { y: 2026, m: 10, d: 26, dow: 1, min: 480 });
    assert.deepEqual(parts(NY, utc(2026, 10, 26, 8, 0)), { y: 2026, m: 10, d: 26, dow: 1, min: 240 });
    // Wednesday 15 Jul 2026 10:00Z + 2 h (CEST) = 12:00: minute 720 (2026-07-01 is a Wednesday).
    assert.deepEqual(parts(BER, utc(2026, 7, 15, 10, 0)), { y: 2026, m: 7, d: 15, dow: 3, min: 720 });
});

test('zoneOffsetMin and localParts are cheap enough to call on every bar', () => {
    // The full history is about 650 000 five-minute bars per instrument. With the per-UTC-date
    // cache 200 000 calls of each take about 40 ms on the research machine; running Intl on every
    // call takes about 800 ms and a new formatter per call about 8 s, so 600 ms separates them.
    const start = utc(2024, 1, 1);
    const t0 = process.hrtime.bigint();
    let acc = 0;
    for (let k = 0; k < 200000; k++) {
        const ts = start + k * 5 * MIN;
        acc += time.zoneOffsetMin(NY, ts) + time.localParts(LON, ts).min;
    }
    const ms = Number(process.hrtime.bigint() - t0) / 1e6;
    assert.ok(Number.isFinite(acc));
    assert.ok(ms < 600, `200 000 calls of each took ${ms.toFixed(0)} ms`);
});

test('fxDay: the day ends at 17:00 New York in winter (22:00 UTC)', () => {
    // Tuesday 2024-01-09 is day 19731 since 1970-01-01 (Date.UTC(2024, 0, 9) / 86 400 000).
    assert.equal(time.fxDay(utc(2024, 1, 9, 21, 55)), 19731, '16:55 EST belongs to Tuesday');
    assert.equal(time.fxDay(utc(2024, 1, 9, 22, 0)), 19732, '17:00 EST starts Wednesday');
    assert.equal(time.fxDay(utc(2024, 1, 9, 22, 5)), 19732, '17:05 EST is Wednesday');
});

test('fxDay: the day ends at 17:00 New York in summer (21:00 UTC)', () => {
    // Tuesday 2024-07-09 is day 19913: 2024-01-01 = 19723, plus 31 + 29 + 31 + 30 + 31 + 30 = 182
    // days to 1 July (19905), plus 8.
    assert.equal(time.fxDay(utc(2024, 7, 9, 20, 55)), 19913, '16:55 EDT belongs to Tuesday');
    assert.equal(time.fxDay(utc(2024, 7, 9, 21, 0)), 19914, '17:00 EDT starts Wednesday');
    assert.equal(time.fxDay(utc(2024, 7, 9, 21, 5)), 19914, '17:05 EDT is Wednesday');
    // The same 21:30 UTC is 16:30 New York in January but 17:30 in July.
    assert.equal(time.fxDay(utc(2024, 1, 9, 21, 30)), 19731);
    assert.equal(time.fxDay(utc(2024, 7, 9, 21, 30)), 19914);
});

test('fxDay / fxDayDow across a weekend: Sunday 17:00 New York opens Monday', () => {
    // Friday 2024-01-12 = 19734, Monday 2024-01-15 = 19737, Tuesday 2024-01-16 = 19738.
    assert.equal(time.fxDay(utc(2024, 1, 12, 21, 55)), 19734, 'Fri 16:55 EST is Friday');
    assert.equal(time.fxDayDow(utc(2024, 1, 12, 21, 55)), 5);
    assert.equal(time.fxDay(utc(2024, 1, 14, 22, 0)), 19737, 'Sun 17:00 EST is Monday');
    assert.equal(time.fxDayDow(utc(2024, 1, 14, 22, 0)), 1);
    assert.equal(time.fxDay(utc(2024, 1, 14, 22, 5)), 19737, 'Sun 17:05 EST is Monday');
    assert.equal(time.fxDay(utc(2024, 1, 15, 21, 55)), 19737, 'Mon 16:55 EST is Monday');
    assert.equal(time.fxDay(utc(2024, 1, 15, 22, 0)), 19738, 'Mon 17:00 EST is Tuesday');
    assert.equal(time.fxDayDow(utc(2024, 1, 15, 22, 0)), 2);
    // Wednesday 17:00 EST (22:00Z) already belongs to Thursday.
    assert.equal(time.fxDayDow(utc(2024, 1, 10, 22, 0)), 4);
});

test('fxDay across the US spring switch weekend: Friday on EST, Sunday open on EDT', () => {
    // Friday 2024-03-08 = 19790 and Monday 2024-03-11 = 19793. The US switched on Sunday 10 Mar
    // 2024 (March 2024 Sundays: 3, 10), so the Sunday open is 17:00 EDT = 21:00Z, not 22:00Z.
    assert.equal(time.fxDay(utc(2024, 3, 8, 21, 55)), 19790, 'Fri 16:55 EST is Friday');
    assert.equal(time.fxDay(utc(2024, 3, 10, 21, 0)), 19793, 'Sun 17:00 EDT is Monday');
    assert.equal(time.fxDay(utc(2024, 3, 10, 21, 5)), 19793, 'Sun 17:05 EDT is Monday');
    assert.equal(time.fxDayDow(utc(2024, 3, 10, 21, 5)), 1);
});

test('isRollover: true from 16:55 New York, false at 16:50 and from 18:10, in winter and summer', () => {
    // Winter (EST): 16:55 NY = 21:55Z, 18:00 = 23:00Z, 18:10 = 23:10Z.
    assert.equal(time.isRollover(utc(2024, 1, 9, 21, 50)), false, '16:50 EST');
    assert.equal(time.isRollover(utc(2024, 1, 9, 21, 54, 59, 999)), false, '16:54:59.999 EST');
    assert.equal(time.isRollover(utc(2024, 1, 9, 21, 55)), true, '16:55 EST');
    assert.equal(time.isRollover(utc(2024, 1, 9, 22, 0)), true, '17:00 EST');
    assert.equal(time.isRollover(utc(2024, 1, 9, 23, 0)), true, '18:00 EST');
    assert.equal(time.isRollover(utc(2024, 1, 9, 23, 10)), false, '18:10 EST');
    // Summer (EDT): every edge one hour earlier in UTC.
    assert.equal(time.isRollover(utc(2024, 7, 9, 20, 50)), false, '16:50 EDT');
    assert.equal(time.isRollover(utc(2024, 7, 9, 20, 55)), true, '16:55 EDT');
    assert.equal(time.isRollover(utc(2024, 7, 9, 22, 0)), true, '18:00 EDT');
    assert.equal(time.isRollover(utc(2024, 7, 9, 22, 10)), false, '18:10 EDT');
    // The same UTC clock is outside the window in the other season.
    assert.equal(time.isRollover(utc(2024, 1, 9, 20, 55)), false, '15:55 EST');
    assert.equal(time.isRollover(utc(2024, 7, 9, 23, 10)), false, '19:10 EDT');
});

test('isRollover (ambiguous end): 18:05 New York itself is still inside the window', () => {
    // "true from 16:55 to 18:05" does not say whether 18:05 is included. Including it widens the
    // spread on one more bar, the reading that is worse for the trader.
    assert.equal(time.isRollover(utc(2024, 1, 9, 23, 5)), true, '18:05 EST');
    assert.equal(time.isRollover(utc(2024, 7, 9, 22, 5)), true, '18:05 EDT');
});
