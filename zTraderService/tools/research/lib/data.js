'use strict';
// Bars from data/research-history, slower timeframes built from them, and FX trading days.
// Everything is typed arrays: an instrument has about 665,000 five-minute bars, and an array of
// small JS arrays per bar would cost several times the memory this machine can spare.

const fs = require('fs');
const os = require('os');
const path = require('path');
const zlib = require('zlib');
const time = require('./time');

const DATA_DIR = path.resolve(__dirname, '..', '..', '..', 'data', 'research-history');

function tidy(p) {
    const home = os.homedir();
    return home && p.startsWith(home) ? `~${p.slice(home.length)}` : p;
}

// ---------------------------------------------------------------------------------------------
// Parsing. The files are [[ts, o, h, l, c, v], ...]. Reading the numbers straight from the bytes
// avoids building 665,000 small arrays. mantissa / 10^k is correctly rounded while the mantissa
// has at most 15 digits and k <= 22, so the values are bit-identical to JSON.parse; anything
// else (exponents, long mantissas, null, objects) falls back to JSON.parse.

const POW10 = [];
for (let k = 0; k <= 22; k++) POW10.push(Number(`1e${k}`));

class Unexpected extends Error {}

function skipWs(buf, p) {
    while (p < buf.length) {
        const ch = buf[p];
        if (ch === 0x20 || ch === 0x0a || ch === 0x0d || ch === 0x09) p++;
        else break;
    }
    return p;
}

function isNumByte(ch) {
    return (ch >= 0x30 && ch <= 0x39) || ch === 0x2e || ch === 0x2d || ch === 0x2b || ch === 0x65 || ch === 0x45;
}

function fastParse(buf) {
    let rows = 0;
    for (let p = buf.indexOf(0x5b); p !== -1; p = buf.indexOf(0x5b, p + 1)) rows++;
    rows = rows > 0 ? rows - 1 : 0;
    const cols = [];
    for (let k = 0; k < 6; k++) cols.push(new Float64Array(rows));
    const len = buf.length;
    let p = skipWs(buf, 0);
    if (buf[p] !== 0x5b) throw new Unexpected('not a JSON array');
    p++;
    let r = 0;
    p = skipWs(buf, p);
    if (buf[p] === 0x5d) return { n: 0, cols };
    for (;;) {
        p = skipWs(buf, p);
        if (buf[p] !== 0x5b || r >= rows) throw new Unexpected('row is not an array');
        p++;
        let col = 0;
        for (;;) {
            p = skipWs(buf, p);
            const start = p;
            let neg = false;
            if (buf[p] === 0x2d) { neg = true; p++; }
            let mant = 0, digits = 0, frac = 0;
            while (p < len) {
                const ch = buf[p];
                if (ch < 0x30 || ch > 0x39) break;
                mant = mant * 10 + (ch - 0x30);
                digits++;
                p++;
            }
            if (buf[p] === 0x2e) {
                p++;
                while (p < len) {
                    const ch = buf[p];
                    if (ch < 0x30 || ch > 0x39) break;
                    mant = mant * 10 + (ch - 0x30);
                    digits++;
                    frac++;
                    p++;
                }
            }
            if (digits === 0) throw new Unexpected('not a number');
            let val;
            const ch = buf[p];
            if (ch === 0x65 || ch === 0x45 || digits > 15 || frac > 22) {
                while (p < len && isNumByte(buf[p])) p++;
                val = Number(buf.toString('latin1', start, p));
                if (Number.isNaN(val)) throw new Unexpected('bad number');
            } else {
                val = frac ? mant / POW10[frac] : mant;
                if (neg) val = -val;
            }
            if (col < 6) cols[col][r] = val;
            col++;
            p = skipWs(buf, p);
            if (buf[p] === 0x2c) { p++; continue; }
            if (buf[p] === 0x5d) { p++; break; }
            throw new Unexpected('bad row');
        }
        if (col < 5) throw new Unexpected('short row');
        r++;
        p = skipWs(buf, p);
        if (buf[p] === 0x2c) { p++; continue; }
        if (buf[p] === 0x5d) break;
        throw new Unexpected('bad array');
    }
    if (r !== rows) throw new Unexpected('row count');
    return { n: r, cols };
}

function slowParse(buf) {
    const rows = JSON.parse(buf.toString('utf8'));
    if (!Array.isArray(rows)) throw new Error('bar file is not a JSON array');
    const n = rows.length;
    const cols = [];
    for (let k = 0; k < 6; k++) cols.push(new Float64Array(n));
    const pick = (row, keys) => {
        for (const key of keys) if (row[key] !== undefined) return row[key];
        return undefined;
    };
    for (let r = 0; r < n; r++) {
        const row = rows[r];
        const vals = Array.isArray(row)
            ? row
            : [pick(row, ['timestamp', 'ts', 't', 'time']), pick(row, ['open', 'o']), pick(row, ['high', 'h']),
                pick(row, ['low', 'l']), pick(row, ['close', 'c']), pick(row, ['volume', 'v', 'tick_volume'])];
        for (let k = 0; k < 6; k++) {
            const x = vals[k];
            cols[k][r] = x === null || x === undefined ? (k === 5 ? 0 : NaN) : Number(x);
        }
    }
    return { n, cols };
}

function toBars(n, cols) {
    const [ts, o, h, l, c, v] = cols;
    for (let k = 0; k < n; k++) {
        if (!Number.isFinite(ts[k]) || !Number.isFinite(o[k]) || !Number.isFinite(h[k]) || !Number.isFinite(l[k]) || !Number.isFinite(c[k])) {
            throw new Error(`bar ${k} has a missing or non-numeric value`);
        }
    }
    let sorted = true;
    for (let k = 1; k < n; k++) if (!(ts[k] > ts[k - 1])) { sorted = false; break; }
    if (sorted) return { n, ts: ts.subarray(0, n), o: o.subarray(0, n), h: h.subarray(0, n), l: l.subarray(0, n), c: c.subarray(0, n), v: v.subarray(0, n) };
    // Out of order or duplicated rows: sort by time and keep the last row of each timestamp
    // (a later fetch page overwrites an earlier one, as in the fetcher).
    const idx = Array.from({ length: n }, (_, k) => k).sort((a, b) => ts[a] - ts[b] || a - b);
    const keep = [];
    for (let k = 0; k < idx.length; k++) {
        if (k + 1 < idx.length && ts[idx[k + 1]] === ts[idx[k]]) continue;
        keep.push(idx[k]);
    }
    const m = keep.length;
    const out = { n: m, ts: new Float64Array(m), o: new Float64Array(m), h: new Float64Array(m), l: new Float64Array(m), c: new Float64Array(m), v: new Float64Array(m) };
    for (let k = 0; k < m; k++) {
        const s = keep[k];
        out.ts[k] = ts[s]; out.o[k] = o[s]; out.h[k] = h[s]; out.l[k] = l[s]; out.c[k] = c[s]; out.v[k] = v[s];
    }
    return out;
}

function parseBars(buf) {
    let parsed;
    try {
        parsed = fastParse(buf);
    } catch (e) {
        if (!(e instanceof Unexpected)) throw e;
        parsed = slowParse(buf);
    }
    return toBars(parsed.n, parsed.cols);
}

/** Path of the file loadBars would read, or null. The gzip file is preferred over plain JSON. */
function barFile(dir, symbol, tf) {
    const base = path.join(dir, `${symbol}_${tf}`);
    if (fs.existsSync(`${base}.json.gz`)) return `${base}.json.gz`;
    if (fs.existsSync(`${base}.json`)) return `${base}.json`;
    return null;
}

/** { n, ts, o, h, l, c, v } as Float64Arrays, oldest first; ts = bar open time, UTC ms. */
function loadBars(dir, symbol, tf) {
    const d = dir || DATA_DIR;
    const file = barFile(d, symbol, tf);
    if (!file) throw new Error(`no bar file ${symbol}_${tf}.json.gz or .json in ${tidy(path.resolve(d))}`);
    const raw = fs.readFileSync(file);
    return parseBars(file.endsWith('.gz') ? zlib.gunzipSync(raw) : raw);
}

function barCount(bars) {
    return bars.n === undefined ? bars.ts.length : bars.n;
}

// ---------------------------------------------------------------------------------------------
// Slower timeframes.

/**
 * Buckets [T, T + minutes) on UTC clock boundaries; a bucket holds the 5-minute bars whose open
 * is inside it, and empty buckets do not exist. lastIdx[k] is the index of the last 5-minute bar
 * in bucket k: slow bar k is known (closed) at 5-minute index i when lastIdx[k] <= i.
 */
function aggregate(bars, minutes) {
    if (!(minutes > 0)) throw new RangeError('aggregate: minutes must be > 0');
    const n = barCount(bars);
    const { ts, o, h, l, c, v } = bars;
    const span = minutes * time.MIN_MS;
    let nb = 0;
    let prev = NaN;
    for (let k = 0; k < n; k++) {
        const T = Math.floor(ts[k] / span) * span;
        if (T !== prev) { nb++; prev = T; }
    }
    const out = {
        n: nb, ts: new Float64Array(nb), o: new Float64Array(nb), h: new Float64Array(nb), l: new Float64Array(nb),
        c: new Float64Array(nb), v: new Float64Array(nb), firstIdx: new Int32Array(nb), lastIdx: new Int32Array(nb),
        minutes, barMs: span,
    };
    let b = -1;
    prev = NaN;
    for (let k = 0; k < n; k++) {
        const T = Math.floor(ts[k] / span) * span;
        if (T !== prev) {
            b++;
            prev = T;
            out.ts[b] = T; out.o[b] = o[k]; out.h[b] = h[k]; out.l[b] = l[k]; out.v[b] = 0;
            out.firstIdx[b] = k;
        }
        if (h[k] > out.h[b]) out.h[b] = h[k];
        if (l[k] < out.l[b]) out.l[b] = l[k];
        out.c[b] = c[k];
        out.v[b] += v ? v[k] : 0;
        out.lastIdx[b] = k;
    }
    return out;
}

/** Index of the last slow bar that is closed at 5-minute index i (lastIdx <= i), or -1. */
function lastClosed(agg, i) {
    const li = agg.lastIdx;
    let lo = 0, hi = agg.n - 1, ans = -1;
    while (lo <= hi) {
        const mid = (lo + hi) >> 1;
        if (li[mid] <= i) { ans = mid; lo = mid + 1; } else hi = mid - 1;
    }
    return ans;
}

// ---------------------------------------------------------------------------------------------
// Per-bar calendar (FX day id and the rollover flag), cached per bars object so that the
// simulator never evaluates a time zone inside its loop.

const calendars = new WeakMap();

function barCalendar(bars) {
    const n = barCount(bars);
    let cal = calendars.get(bars);
    // rebuilt when the bars object was given new timestamps (cheap checks, not a full compare)
    if (cal === undefined || cal.ts !== bars.ts || cal.n !== n || cal.t0 !== bars.ts[0] || cal.t1 !== bars.ts[n - 1]) {
        const ts = bars.ts;
        const fx = new Int32Array(n);
        const roll = new Uint8Array(n);
        for (let k = 0; k < n; k++) {
            fx[k] = time.fxDay(ts[k]);
            roll[k] = time.isRollover(ts[k]) ? 1 : 0;
        }
        cal = { ts, n, t0: ts[0], t1: ts[n - 1], fx, roll };
        calendars.set(bars, cal);
    }
    return cal;
}

/**
 * One row per FX trading day present in the data: { n, id (fxDay), o, h, l, c, firstIdx,
 * lastIdx, dow (1 = Monday ... 5 = Friday; 6 and 0 only for instruments that trade at weekends) }.
 */
function fxDays(bars) {
    const n = barCount(bars);
    const fx = barCalendar(bars).fx;
    let nd = 0;
    for (let k = 0; k < n; k++) if (k === 0 || fx[k] !== fx[k - 1]) nd++;
    const out = {
        n: nd, id: new Int32Array(nd), o: new Float64Array(nd), h: new Float64Array(nd), l: new Float64Array(nd),
        c: new Float64Array(nd), firstIdx: new Int32Array(nd), lastIdx: new Int32Array(nd), dow: new Int8Array(nd),
    };
    const { o, h, l, c } = bars;
    let d = -1;
    for (let k = 0; k < n; k++) {
        if (k === 0 || fx[k] !== fx[k - 1]) {
            d++;
            out.id[d] = fx[k]; out.o[d] = o[k]; out.h[d] = h[k]; out.l[d] = l[k];
            out.firstIdx[d] = k;
            out.dow[d] = time.dowOfDay(fx[k]);
        }
        if (h[k] > out.h[d]) out.h[d] = h[k];
        if (l[k] < out.l[d]) out.l[d] = l[k];
        out.c[d] = c[k];
        out.lastIdx[d] = k;
    }
    return out;
}

/** Int32Array mapping every 5-minute bar to its row in fxDays(bars). */
function dayOfBar(days, n) {
    const out = new Int32Array(n).fill(-1);
    for (let d = 0; d < days.n; d++) out.fill(d, days.firstIdx[d], days.lastIdx[d] + 1);
    return out;
}

module.exports = {
    DATA_DIR, tidy,
    loadBars, parseBars, barFile, barCount,
    aggregate, lastClosed,
    fxDays, dayOfBar, barCalendar,
};
