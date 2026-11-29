'use strict';
// lib/data.js: loading the gzip JSON history, slow bars bucketed on UTC clock boundaries with the
// index of their last 5-minute bar, and one row per FX trading day.

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const zlib = require('node:zlib');
const { utc, makeBars } = require('./helpers');
const data = require('../lib/data');

// Fixture files go to the repository's scratch area, never into the source tree.
const SCRATCH = process.env.RESEARCH_TEST_TMP
    || path.resolve(__dirname, '..', '..', '..', '..', '.local', 'research', 'tmp');

function tempDir(t) {
    fs.mkdirSync(SCRATCH, { recursive: true });
    const dir = fs.mkdtempSync(path.join(SCRATCH, 'loadbars-'));
    t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
    return dir;
}

test('loadBars reads [ts, o, h, l, c, v] rows into Float64Arrays and prefers .json.gz over .json', (t) => {
    const dir = tempDir(t);
    const gzRows = [
        [utc(2024, 1, 10, 14, 0), 1.1, 1.2, 1.0, 1.15, 10],
        [utc(2024, 1, 10, 14, 5), 1.15, 1.25, 1.1, 1.2, 12],
        [utc(2024, 1, 10, 14, 20), 1.2, 1.3, 1.19, 1.21, 7],
    ];
    // A different plain .json next to it: if it were read, every value below would be 9.
    const plainRows = [[utc(2020, 1, 1), 9, 9, 9, 9, 9]];
    fs.writeFileSync(path.join(dir, 'TEST_M5.json.gz'), zlib.gzipSync(JSON.stringify(gzRows)));
    fs.writeFileSync(path.join(dir, 'TEST_M5.json'), JSON.stringify(plainRows));

    const b = data.loadBars(dir, 'TEST', 'M5');
    assert.equal(b.n, 3);
    for (const k of ['ts', 'o', 'h', 'l', 'c', 'v']) assert.ok(b[k] instanceof Float64Array, `${k} is a Float64Array`);
    assert.deepEqual(Array.from(b.ts), gzRows.map((r) => r[0]));
    assert.deepEqual(Array.from(b.o), [1.1, 1.15, 1.2]);
    assert.deepEqual(Array.from(b.h), [1.2, 1.25, 1.3]);
    assert.deepEqual(Array.from(b.l), [1.0, 1.1, 1.19]);
    assert.deepEqual(Array.from(b.c), [1.15, 1.2, 1.21]);
    assert.deepEqual(Array.from(b.v), [10, 12, 7]);
});

test('loadBars reads other timeframes from <SYMBOL>_<TF>.json.gz', (t) => {
    const dir = tempDir(t);
    const rows = [[utc(2024, 1, 10, 0, 0), 2000, 2010, 1990, 2005, 1000]];
    fs.writeFileSync(path.join(dir, 'XAUUSD_D1.json.gz'), zlib.gzipSync(JSON.stringify(rows)));
    const b = data.loadBars(dir, 'XAUUSD', 'D1');
    assert.equal(b.n, 1);
    assert.deepEqual([b.ts[0], b.o[0], b.h[0], b.l[0], b.c[0], b.v[0]], rows[0]);
});

// 5-minute bars of Wednesday 2024-01-10 with holes: 10:10-10:15, 10:25-11:55 and 12:10-13:50 are
// missing, so consecutive rows are not 5 minutes apart.
function gappyBars() {
    return makeBars([
        [utc(2024, 1, 10, 9, 50), 10, 11, 9, 10.5, 1], // 0
        [utc(2024, 1, 10, 9, 55), 10.5, 12, 10, 11, 2], // 1
        [utc(2024, 1, 10, 10, 0), 11, 11.5, 10.5, 11.2, 3], // 2
        [utc(2024, 1, 10, 10, 5), 11.2, 13, 11, 12.5, 4], // 3
        [utc(2024, 1, 10, 10, 20), 12.5, 12.8, 8, 9, 5], // 4
        [utc(2024, 1, 10, 12, 0), 9, 9.5, 8.5, 9.2, 6], // 5
        [utc(2024, 1, 10, 12, 5), 9.2, 10, 9.1, 9.8, 7], // 6
        [utc(2024, 1, 10, 13, 55), 10, 10.5, 9.5, 10.2, 8], // 7
        [utc(2024, 1, 10, 14, 0), 10.2, 10.4, 10, 10.1, 9], // 8
    ]);
}

function rows(agg) {
    const out = [];
    for (let k = 0; k < agg.n; k++) {
        out.push([agg.ts[k], agg.o[k], agg.h[k], agg.l[k], agg.c[k], agg.v[k], agg.lastIdx[k]]);
    }
    return out;
}

test('aggregate(60): UTC hour buckets, no bucket for the empty 11:00 hour, lastIdx per bucket', () => {
    const agg = data.aggregate(gappyBars(), 60);
    assert.ok(agg.lastIdx instanceof Int32Array, 'lastIdx is an Int32Array');
    // [ts = bucket start, o = first open, h = max, l = min, c = last close, v = sum, lastIdx]
    assert.deepEqual(rows(agg), [
        [utc(2024, 1, 10, 9, 0), 10, 12, 9, 11, 3, 1], // bars 0-1: v 1 + 2
        [utc(2024, 1, 10, 10, 0), 11, 13, 8, 9, 12, 4], // bars 2-4: v 3 + 4 + 5
        [utc(2024, 1, 10, 12, 0), 9, 10, 8.5, 9.8, 13, 6], // bars 5-6: v 6 + 7
        [utc(2024, 1, 10, 13, 0), 10, 10.5, 9.5, 10.2, 8, 7], // bar 7 only (13:55)
        [utc(2024, 1, 10, 14, 0), 10.2, 10.4, 10, 10.1, 9, 8], // bar 8 only
    ]);
});

test('aggregate(15): quarter-hour buckets split 10:00-10:15 from 10:15-10:30', () => {
    const agg = data.aggregate(gappyBars(), 15);
    assert.deepEqual(rows(agg), [
        [utc(2024, 1, 10, 9, 45), 10, 12, 9, 11, 3, 1], // bars 0-1
        [utc(2024, 1, 10, 10, 0), 11, 13, 10.5, 12.5, 7, 3], // bars 2-3: v 3 + 4
        [utc(2024, 1, 10, 10, 15), 12.5, 12.8, 8, 9, 5, 4], // bar 4 (10:20)
        [utc(2024, 1, 10, 12, 0), 9, 10, 8.5, 9.8, 13, 6], // bars 5-6
        [utc(2024, 1, 10, 13, 45), 10, 10.5, 9.5, 10.2, 8, 7], // bar 7 (13:55)
        [utc(2024, 1, 10, 14, 0), 10.2, 10.4, 10, 10.1, 9, 8], // bar 8
    ]);
});

test('aggregate(240): H4 buckets start at 08:00 and 12:00 UTC', () => {
    const agg = data.aggregate(gappyBars(), 240);
    assert.deepEqual(rows(agg), [
        [utc(2024, 1, 10, 8, 0), 10, 13, 8, 9, 15, 4], // bars 0-4: v 1 + 2 + 3 + 4 + 5
        [utc(2024, 1, 10, 12, 0), 9, 10.5, 8.5, 10.1, 30, 8], // bars 5-8: v 6 + 7 + 8 + 9
    ]);
});

test('aggregate(1440): D1 buckets on UTC midnight, not on the 17:00 New York FX day', () => {
    // 23:50Z and 00:00Z are both in the FX day of Wednesday 10 Jan (18:50 and 19:00 EST on the
    // 9th), but they sit on two UTC dates, so they fall in two buckets.
    const bars = makeBars([
        [utc(2024, 1, 9, 23, 50), 100, 101, 99, 100.5, 1],
        [utc(2024, 1, 9, 23, 55), 100.5, 102, 100, 101, 1],
        [utc(2024, 1, 10, 0, 0), 101, 101.5, 98, 99, 1],
        [utc(2024, 1, 10, 0, 5), 99, 99.5, 98.5, 99.2, 1],
    ]);
    const agg = data.aggregate(bars, 1440);
    assert.deepEqual(rows(agg), [
        [utc(2024, 1, 9), 100, 102, 99, 101, 2, 1],
        [utc(2024, 1, 10), 101, 101.5, 98, 99.2, 2, 3],
    ]);
});

test('fxDays: one row per FX day across a weekend, Sunday evening bars belong to Monday', () => {
    const bars = makeBars([
        [utc(2024, 1, 12, 21, 45), 100, 102, 99, 101], // 0 Fri 16:45 EST
        [utc(2024, 1, 12, 21, 50), 101, 103, 100, 102], // 1 Fri 16:50 EST
        [utc(2024, 1, 12, 21, 55), 102, 102.5, 98, 98.5], // 2 Fri 16:55 EST (last bar of Friday)
        [utc(2024, 1, 14, 22, 5), 99, 100, 98.8, 99.5], // 3 Sun 17:05 EST = Monday
        [utc(2024, 1, 14, 22, 10), 99.5, 104, 99, 103], // 4 Sun 17:10 EST = Monday
        [utc(2024, 1, 15, 14, 0), 103, 103.5, 101, 102], // 5 Mon 09:00 EST
        [utc(2024, 1, 15, 21, 55), 102, 105, 101.5, 104.5], // 6 Mon 16:55 EST (last bar of Monday)
        [utc(2024, 1, 15, 22, 0), 104.5, 106, 104, 105.5], // 7 Mon 17:00 EST = Tuesday
    ]);
    const days = data.fxDays(bars);
    assert.equal(days.n, 3);
    assert.ok(days.id instanceof Int32Array, 'id is an Int32Array');
    assert.ok(days.firstIdx instanceof Int32Array && days.lastIdx instanceof Int32Array, 'first/lastIdx are Int32Arrays');
    assert.ok(days.dow instanceof Int8Array, 'dow is an Int8Array');
    for (const k of ['o', 'h', 'l', 'c']) assert.ok(days[k] instanceof Float64Array, `${k} is a Float64Array`);
    // Ids: Friday 12 Jan = 19734, Monday 15 Jan = 19737, Tuesday 16 Jan = 19738.
    assert.deepEqual(Array.from(days.id), [19734, 19737, 19738]);
    assert.deepEqual(Array.from(days.dow), [5, 1, 2]);
    assert.deepEqual(Array.from(days.firstIdx), [0, 3, 7]);
    assert.deepEqual(Array.from(days.lastIdx), [2, 6, 7]);
    // Friday: open of bar 0, max high 103 (bar 1), min low 98 (bar 2), close of bar 2.
    // Monday: open of bar 3, max high 105 (bar 6), min low 98.8 (bar 3), close of bar 6.
    assert.deepEqual(Array.from(days.o), [100, 99, 104.5]);
    assert.deepEqual(Array.from(days.h), [103, 105, 106]);
    assert.deepEqual(Array.from(days.l), [98, 98.8, 104]);
    assert.deepEqual(Array.from(days.c), [98.5, 104.5, 105.5]);
});

test('fxDays: in summer the day changes at 21:00 UTC', () => {
    const bars = makeBars([
        [utc(2024, 7, 9, 20, 55), 100, 101, 99, 100], // 16:55 EDT Tuesday
        [utc(2024, 7, 9, 21, 0), 100, 102, 99.5, 101], // 17:00 EDT = Wednesday
    ]);
    const days = data.fxDays(bars);
    // Tuesday 9 Jul 2024 = 19913, Wednesday = 19914.
    assert.deepEqual(Array.from(days.id), [19913, 19914]);
    assert.deepEqual(Array.from(days.dow), [2, 3]);
    assert.deepEqual(Array.from(days.firstIdx), [0, 1]);
    assert.deepEqual(Array.from(days.lastIdx), [0, 1]);
});
