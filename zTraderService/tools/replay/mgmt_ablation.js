/**
 * Addendum E1 of tools/research/plan.md: re-simulate every filled order of a saved replay under
 * other management rules, on the same 5-minute bid bars and with the mechanics of ta_replay.js.
 * Each variant is paired against the current rule (M0) on identical entries.
 *
 *   node tools/replay/mgmt_ablation.js . <dir of ta_replay --out files> <out.json> [--unlock-test]
 *
 * The directory holds traded_si.jsonl.gz and traded_sp.jsonl.gz (the traded pairs) and
 * clones.jsonl.gz (pairs replayed with --clone), each written by ta_replay.js --out and gzipped.
 * They must come from `ta_replay.js --scalp-flat off`: M0 is the management of before 1 Dec 2026
 * (no time exit) and has to reproduce every stored trade.
 *
 * Reads fills before 2025-01-01 only (train 2018-22, validation 2023-24) unless --unlock-test.
 */
const fs = require('fs');
const path = require('path');
const zlib = require('zlib');

const [SVC, F0, OUT] = process.argv.slice(2);
const UNLOCK = process.argv.includes('--unlock-test');
const HIST = path.join(SVC, 'data/research-history');
const M5 = 300_000;
const SPREAD = {
    EURUSD: 0.00002,
    GBPUSD: 0.00003,
    USDJPY: 0.003,
    XAUUSD: 0.15,
    AUDUSD: 0.00003,
    NZDUSD: 0.00005,
    USDCAD: 0.00004,
    USDCHF: 0.00004,
    EURGBP: 0.00004,
    EURJPY: 0.006,
    GBPJPY: 0.01,
};
const COMMISSION = 0.00006;
const T_VAL = Date.UTC(2023, 0, 1);
const T_TEST = Date.UTC(2025, 0, 1);

const VARIANTS = {
    M0: { be: true, trail: true, tp: 'ta' },
    M1: { be: false, trail: false, tp: 'ta' },
    M2: { be: true, trail: false, tp: 'ta' },
    M3: { be: false, trail: true, tp: 'ta' },
    M4: { be: true, trail: true, tp: 'none' },
    M5: { be: false, trail: false, tp: '1R' },
    M6: { be: true, trail: true, tp: 'ta', flat: 'day' },
    M7: { be: true, trail: true, tp: 'ta', flat: 'london' },
    M8: { be: true, trail: true, tp: 'ta', flat: 'friday' },
};
const FOR_MODE = {
    scalp: ['M0', 'M1', 'M2', 'M3', 'M4', 'M5', 'M6', 'M7', 'M8'],
    intraday: ['M0', 'M1', 'M2', 'M3', 'M4', 'M5', 'M6', 'M7', 'M8'],
    swing: ['M0', 'M1', 'M2', 'M3', 'M4', 'M5', 'M8'],
};

// ---------- New York wall clock ----------
const fmt = new Intl.DateTimeFormat('en-US', {
    timeZone: 'America/New_York',
    hourCycle: 'h23',
    year: 'numeric',
    month: 'numeric',
    day: 'numeric',
    hour: 'numeric',
    minute: 'numeric',
    weekday: 'short',
});
const DOW = { Sun: 0, Mon: 1, Tue: 2, Wed: 3, Thu: 4, Fri: 5, Sat: 6 };
function ny(ts) {
    const o = {};
    for (const p of fmt.formatToParts(new Date(ts))) o[p.type] = p.value;
    return { y: +o.year, m: +o.month, d: +o.day, hh: +o.hour, mm: +o.minute, dow: DOW[o.weekday] };
}
/** UTC ms of a New York wall time on the New York calendar day `dayShift` days after (y, m, d) */
function nyToUtc(y, m, d, dayShift, hh, mm) {
    const guess = Date.UTC(y, m - 1, d + dayShift, hh + 5, mm);
    return ny(guess).hh === hh ? guess : guess - 3_600_000;
}
function flatTime(kind, fillTs) {
    const p = ny(fillTs);
    if (kind === 'day') {
        const t = nyToUtc(p.y, p.m, p.d, 0, 16, 50);
        return fillTs < t ? t : nyToUtc(p.y, p.m, p.d, 1, 16, 50);
    }
    if (kind === 'london') {
        const t = nyToUtc(p.y, p.m, p.d, 0, 11, 0);
        return fillTs < t ? t : nyToUtc(p.y, p.m, p.d, 1, 11, 0);
    }
    // friday of the fill's week (Saturday counts as the week that follows)
    const shift = p.dow === 6 ? 6 : 5 - p.dow;
    const t = nyToUtc(p.y, p.m, p.d, shift, 16, 50);
    return fillTs < t ? t : nyToUtc(p.y, p.m, p.d, shift + 7, 16, 50);
}

// ---------- data ----------
function loadBars(symbol) {
    const rows = JSON.parse(zlib.gunzipSync(fs.readFileSync(path.join(HIST, `${symbol}_M5.json.gz`))).toString('utf8'));
    const n = rows.length;
    const b = {
        n,
        ts: new Float64Array(n),
        o: new Float64Array(n),
        h: new Float64Array(n),
        l: new Float64Array(n),
        c: new Float64Array(n),
    };
    for (let i = 0; i < n; i++) {
        const r = rows[i];
        b.ts[i] = r[0];
        b.o[i] = r[1];
        b.h[i] = r[2];
        b.l[i] = r[3];
        b.c[i] = r[4];
    }
    return b;
}
/** first index with ts >= t */
function lowerBound(ts, t) {
    let lo = 0;
    let hi = ts.length;
    while (lo < hi) {
        const mid = (lo + hi) >> 1;
        if (ts[mid] < t) lo = mid + 1;
        else hi = mid;
    }
    return lo;
}
function readTrades(file) {
    const out = [];
    for (const line of zlib.gunzipSync(fs.readFileSync(file)).toString('utf8').split('\n')) {
        if (!line) continue;
        const t = JSON.parse(line);
        if (!['tp', 'sl', 'be', 'trail'].includes(t.outcome)) continue;
        if (!UNLOCK && t.fillTs >= T_TEST) continue;
        out.push(t);
    }
    return out;
}

// ---------- one trade under one variant ----------
const OFFSET = { scalp: 10_000, intraday: 15_000, swing: 20_000 };
function sim(tr, B, v) {
    const sp = SPREAD[tr.symbol];
    const buy = tr.dir > 0;
    const { entry, risk, dir } = tr;
    const cost = sp + COMMISSION * entry;
    const fin = (px, outcome, ts) => ({ outcome, r: (dir * (px - entry) - cost) / risk, exitTs: ts });
    const tp = v.tp === 'none' ? null : v.tp === '1R' ? entry + dir * risk : tr.tp;
    const tExit = v.flat ? flatTime(v.flat, tr.fillTs) : null;
    let stop = tr.sl;
    let be = false;
    let beStop = null;
    let moved = false;
    const pending = tr.fillTs % M5 === 0; // filled as a resting order inside the bar that starts at fillTs
    let i = pending ? lowerBound(B.ts, tr.fillTs) : lowerBound(B.ts, tr.fillTs - OFFSET[tr.mode]);
    if (pending) {
        if (B.ts[i] !== tr.fillTs) return { outcome: 'nobar', r: NaN, exitTs: 0 };
        const slNow = buy ? B.l[i] <= stop : B.h[i] + sp >= stop;
        if (slNow) return fin(stop, 'sl', B.ts[i]);
        i++;
    }
    for (; i < B.n; i++) {
        if (tExit != null && B.ts[i] >= tExit) return fin(buy ? B.o[i] : B.o[i] + sp, 'time', B.ts[i]);
        const slHit = buy ? B.l[i] <= stop : B.h[i] + sp >= stop;
        if (slHit) return fin(stop, moved ? (stop === beStop ? 'be' : 'trail') : 'sl', B.ts[i]);
        if (tp != null) {
            const tpHit = buy ? B.h[i] >= tp : B.l[i] + sp <= tp;
            if (tpHit) return fin(tp, 'tp', B.ts[i]);
        }
        if (tExit != null && B.ts[i] + M5 >= tExit) return fin(buy ? B.c[i] : B.c[i] + sp, 'time', B.ts[i]);
        const best = buy ? B.h[i] : B.l[i] + sp;
        const progress = (dir * (best - entry)) / risk;
        if (v.be && progress >= 1 && !be) {
            be = true;
            moved = true;
            beStop = entry + dir * 0.1 * risk;
            stop = beStop;
        }
        if (v.trail && progress >= 1.5 && (be || !v.be)) {
            const trail = best - dir * 0.75 * risk;
            if (dir * (trail - stop) >= 0.25 * risk) {
                stop = trail;
                moved = true;
            }
        }
    }
    const last = B.n - 1;
    return fin(buy ? B.c[last] : B.c[last] + sp, 'open', B.ts[last]);
}

// ---------- statistics ----------
function stat(rows, key) {
    // rows: [{day, x}] — mean and day-clustered t (sum of daily sums / sqrt(sum of squared daily sums))
    const n = rows.length;
    if (!n) return { n: 0 };
    const by = new Map();
    let sum = 0;
    for (const r of rows) {
        sum += r[key];
        by.set(r.day, (by.get(r.day) ?? 0) + r[key]);
    }
    let ss = 0;
    for (const s of by.values()) ss += s * s;
    return { n, mean: sum / n, t: ss > 0 ? sum / Math.sqrt(ss) : 0, days: by.size };
}

// ---------- run ----------
const GROUPS = { traded: ['traded_si', 'traded_sp'], untuned: ['clones'] };
const bars = new Map();
const result = { variants: VARIANTS, check: {}, cells: [], perSymbol: [] };
const dump = [];
for (const [group, files] of Object.entries(GROUPS)) {
    const trades = files.flatMap((f) => readTrades(path.join(F0, `${f}.jsonl.gz`))).filter((t) => FOR_MODE[t.mode]);
    const check = { trades: trades.length, outcomeMismatch: 0, rMismatch: 0, nobar: 0, worst: 0 };
    const rows = [];
    for (const symbol of [...new Set(trades.map((t) => t.symbol))].sort()) {
        if (!bars.has(symbol)) bars.set(symbol, loadBars(symbol));
        const B = bars.get(symbol);
        for (const tr of trades.filter((t) => t.symbol === symbol)) {
            const split = tr.fillTs < T_VAL ? 'train' : tr.fillTs < T_TEST ? 'validation' : 'test';
            const day = Math.floor(tr.fillTs / 86_400_000);
            const base = sim(tr, B, VARIANTS.M0);
            if (base.outcome === 'nobar') {
                check.nobar++;
                continue;
            }
            if (base.outcome !== tr.outcome) check.outcomeMismatch++;
            const dr = Math.abs(base.r - tr.r);
            if (dr > 1e-9) check.rMismatch++;
            check.worst = Math.max(check.worst, dr);
            for (const name of FOR_MODE[tr.mode]) {
                const res = name === 'M0' ? base : sim(tr, B, VARIANTS[name]);
                rows.push({
                    group,
                    mode: tr.mode,
                    symbol,
                    split,
                    day,
                    variant: name,
                    r: res.r,
                    d: res.r - base.r,
                    outcome: res.outcome,
                    hold: (res.exitTs - tr.fillTs) / 3_600_000,
                });
                if (group === 'traded') dump.push([tr.mode, symbol, tr.fillTs, name, +res.r.toFixed(4), res.outcome]);
            }
        }
    }
    result.check[group] = check;
    const keyOf = (r) => `${r.mode}|${r.variant}|${r.split}`;
    const cells = new Map();
    for (const r of rows) {
        if (!cells.has(keyOf(r))) cells.set(keyOf(r), []);
        cells.get(keyOf(r)).push(r);
    }
    for (const [k, rs] of cells) {
        const [mode, variant, split] = k.split('|');
        const R = stat(rs, 'r');
        const D = stat(rs, 'd');
        const oc = {};
        for (const r of rs) oc[r.outcome] = (oc[r.outcome] ?? 0) + 1;
        const holds = rs.map((r) => r.hold).sort((a, b) => a - b);
        result.cells.push({
            group,
            mode,
            variant,
            split,
            n: R.n,
            days: R.days,
            win: rs.filter((r) => r.r > 0).length / rs.length,
            meanR: R.mean,
            tR: R.t,
            meanD: D.mean,
            tD: D.t,
            outcomes: oc,
            holdMedianH: holds[holds.length >> 1],
            holdP90H: holds[Math.floor(holds.length * 0.9)],
        });
        const bySym = new Map();
        for (const r of rs) {
            if (!bySym.has(r.symbol)) bySym.set(r.symbol, []);
            bySym.get(r.symbol).push(r);
        }
        for (const [symbol, ss] of bySym) {
            const a = stat(ss, 'r');
            const b = stat(ss, 'd');
            result.perSymbol.push({
                group,
                mode,
                variant,
                split,
                symbol,
                n: a.n,
                meanR: a.mean,
                tR: a.t,
                meanD: b.mean,
                tD: b.t,
            });
        }
    }
}
fs.writeFileSync(OUT, JSON.stringify(result));
fs.writeFileSync(OUT.replace(/\.json$/, '-trades.jsonl'), dump.map((x) => JSON.stringify(x)).join('\n') + '\n');
console.log(JSON.stringify(result.check, null, 1));
