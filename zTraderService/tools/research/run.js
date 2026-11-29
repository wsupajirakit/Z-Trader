#!/usr/bin/env node
'use strict';
// Research runner: strategies x params x exits x instruments on the broker's 5-minute bars.
// One instrument is in memory at a time. Signals are generated once per parameter set and then
// simulated under every exit; results are written as additive rows (so any pooling can be done
// later without re-running) plus the pooled daily R series that the day-block bootstrap needs.

const fs = require('fs');
const os = require('os');
const path = require('path');
const zlib = require('zlib');

const time = require('./lib/time');
const data = require('./lib/data');
const { COSTS, costFor } = require('./lib/costs');
const sim = require('./lib/sim');
const features = require('./lib/features');
const stats = require('./lib/stats');

const REPO = path.resolve(__dirname, '..', '..', '..');
const RUNS_DIR = path.join(REPO, '.local', 'research', 'runs');
const SPLITS = ['train', 'validation', 'test'];
// the instruments the bot has trading profiles for (the defaults of tools/replay/ta_replay.js)
const TRADED = ['EURUSD', 'GBPUSD', 'USDJPY', 'XAUUSD'];
const FILE_CAP = 20 * 1024 * 1024 - 256 * 1024; // every output file stays below 20 MB
const BIG_FILE = 1024 * 1024;                    // above this, check the free disk first
const MIN_FREE = 300 * 1024 * 1024;
const { DAY_MS, WEEK_MS } = time;

const USAGE = `usage: node tools/research/run.js --strategies <id,id> --symbols <A,B|all|fx|traded|metal|index|energy|crypto>
       [--from YYYY-MM-DD] [--to YYYY-MM-DD] [--spread-mult 1] [--rollover-mult 5]
       [--out <dir under ~/project/Z-Trader/.local/research/runs>] [--trades <strategy id>] [--data <bar dir>]
       [--costs broker-avg]   (the lowest published broker average spreads, lib/costs.js)
       [--unlock-test]   (without it --to must be 2024-12-31 or earlier: the test period is run once, at the end)`;

const tidy = data.tidy;

function parseArgs(argv) {
    const a = {};
    for (let k = 0; k < argv.length; k++) {
        const s = argv[k];
        if (!s.startsWith('--')) throw new Error(`unexpected argument ${s}\n${USAGE}`);
        const eq = s.indexOf('=');
        if (eq > 0) a[s.slice(2, eq)] = s.slice(eq + 1);
        else if (k + 1 < argv.length && !argv[k + 1].startsWith('--')) a[s.slice(2)] = argv[++k];
        else a[s.slice(2)] = true;
    }
    return a;
}

function resolveSymbols(spec) {
    const all = Object.keys(COSTS);
    if (spec === 'all') return all;
    if (spec === 'traded') return TRADED.slice();
    if (['fx', 'metal', 'index', 'energy', 'crypto'].includes(spec)) return all.filter((s) => COSTS[s].cls === spec);
    const list = String(spec).split(',').map((s) => s.trim().toUpperCase()).filter(Boolean);
    for (const s of list) if (!COSTS[s]) throw new Error(`unknown symbol ${s} (no cost entry)`);
    return [...new Set(list)];
}

function resolveOut(arg) {
    let p;
    if (!arg || arg === true) {
        p = path.join(RUNS_DIR, new Date().toISOString().slice(0, 16).replace(/[-:]/g, '').replace('T', '-'));
    } else {
        let s = String(arg);
        if (s === '~' || s.startsWith('~/')) s = path.join(os.homedir(), s.slice(1));
        p = path.isAbsolute(s) ? path.resolve(s) : path.resolve(RUNS_DIR, s);
    }
    const rel = path.relative(RUNS_DIR, p);
    if (rel === '' || rel.startsWith('..') || path.isAbsolute(rel)) throw new Error(`--out must be a folder under ${tidy(RUNS_DIR)}`);
    return p;
}

function parseDay(s, name) {
    if (s === undefined) return undefined;
    if (!/^\d{4}-\d{2}-\d{2}$/.test(s)) throw new Error(`--${name} must be YYYY-MM-DD`);
    const ms = Date.parse(`${s}T00:00:00Z`);
    if (!Number.isFinite(ms)) throw new Error(`--${name}: bad date ${s}`);
    return ms;
}

function loadStrategy(id) {
    if (!/^[A-Za-z0-9_-]+$/.test(id)) throw new Error(`bad strategy id ${id}`);
    const file = path.join(__dirname, 'strategies', `${id}.js`);
    if (!fs.existsSync(file)) throw new Error(`no strategy ${id} (strategies/${id}.js)`);
    const st = require(file);
    const bad = (why) => { throw new Error(`strategy ${id}: ${why}`); };
    if (st.id !== id) bad(`exports id ${st.id}`);
    if (!Array.isArray(st.grid) || st.grid.length === 0) bad('grid must be a non-empty array');
    if (!Array.isArray(st.exits) || st.exits.length === 0) bad('exits must be a non-empty array');
    const ids = new Set();
    for (const e of st.exits) {
        if (!e.id || !/^[A-Za-z0-9_.+-]+$/.test(e.id)) bad(`exit id ${e.id}`);
        if (ids.has(e.id)) bad(`duplicate exit id ${e.id}`);
        ids.add(e.id);
    }
    if (st.refExit !== undefined && !ids.has(st.refExit)) bad(`refExit ${st.refExit} is not an exit id`);
    if (typeof st.generate !== 'function') bad('generate(ctx, params) missing');
    if (st.symbols !== null && st.symbols !== undefined && !Array.isArray(st.symbols)) bad('symbols must be an array or null');
    return st;
}

function paramKey(st, p) {
    const raw = typeof st.key === 'function'
        ? String(st.key(p))
        : Object.keys(p).map((k) => `${k}=${p[k]}`).join(',');
    return raw.replace(/[^A-Za-z0-9=,._+-]/g, '_');
}

// ---------------------------------------------------------------------------------------------
// Output files that never exceed the size cap (a full run rolls over into numbered parts) and
// never grow past 1 MB unless the disk still has 300 MB free.

function freeBytes(dir) {
    try {
        const s = fs.statfsSync(dir);
        return s.bavail * s.bsize;
    } catch (_) {
        return 0;
    }
}

const warnings = [];

class CappedFile {
    constructor(file, opts) {
        this.base = file;
        this.gzip = !!(opts && opts.gzip);
        this.header = (opts && opts.header) || '';
        this.part = 1;
        this.file = file;
        this.files = [];
        this.size = 0;
        this.buf = [];
        this.bufLen = 0;
        this.refused = false;
        this.started = false;
    }

    write(text) {
        if (this.refused) return;
        this.buf.push(text);
        this.bufLen += text.length;
        if (this.bufLen >= 512 * 1024) this.flush();
    }

    partName(k) {
        if (k === 1) return this.base;
        const m = this.base.match(/^(.*?)(\.[a-z]+(\.gz)?)$/);
        return m ? `${m[1]}.part${k}${m[2]}` : `${this.base}.part${k}`;
    }

    flush() {
        if (this.refused || (this.bufLen === 0 && this.started)) return;
        const text = (this.size === 0 ? this.header : '') + this.buf.join('');
        this.buf = [];
        this.bufLen = 0;
        let chunk = Buffer.from(text, 'utf8');
        if (this.gzip) chunk = zlib.gzipSync(chunk, { level: 9 });
        if (this.size > 0 && this.size + chunk.length > FILE_CAP) {
            this.part++;
            this.file = this.partName(this.part);
            this.size = 0;
            chunk = Buffer.from(this.header + text, 'utf8');
            if (this.gzip) chunk = zlib.gzipSync(chunk, { level: 9 });
        }
        if (this.size + chunk.length > BIG_FILE && freeBytes(path.dirname(this.file)) < MIN_FREE) {
            this.refused = true;
            warnings.push(`NOT WRITTEN past 1 MB: ${tidy(this.file)} (less than 300 MB free on the disk)`);
            return;
        }
        if (this.size === 0) fs.writeFileSync(this.file, chunk);
        else fs.appendFileSync(this.file, chunk);
        if (!this.files.includes(this.file)) this.files.push(this.file);
        this.size += chunk.length;
        this.started = true;
    }
}

function writeSmall(file, text) {
    if (Buffer.byteLength(text) > BIG_FILE && freeBytes(path.dirname(file)) < MIN_FREE) {
        warnings.push(`NOT WRITTEN: ${tidy(file)} is above 1 MB and less than 300 MB is free on the disk`);
        return false;
    }
    if (Buffer.byteLength(text) > FILE_CAP) {
        warnings.push(`NOT WRITTEN: ${tidy(file)} would exceed 20 MB`);
        return false;
    }
    fs.writeFileSync(file, text);
    return true;
}

// ---------------------------------------------------------------------------------------------
// Additive counters: rows of the same variant can be pooled over instruments, splits or years.

function newAcc() {
    return {
        signals: 0, n: 0, fills: 0, expired: 0, busy: 0, skipped: 0, unresolved: 0,
        wins: 0, sumR: 0, sumR2: 0, sumWinR: 0, sumLossR: 0, cum: 0, peak: 0, maxDD: 0,
    };
}

function addTrade(a, r) {
    a.n++;
    a.fills++;
    a.sumR += r;
    a.sumR2 += r * r;
    if (r > 0) { a.wins++; a.sumWinR += r; } else a.sumLossR += r;
    a.cum += r;
    if (a.cum > a.peak) a.peak = a.cum;
    if (a.peak - a.cum > a.maxDD) a.maxDD = a.peak - a.cum;
}

function pool(into, a) {
    for (const k of ['signals', 'n', 'fills', 'expired', 'busy', 'skipped', 'unresolved', 'wins', 'sumR', 'sumR2', 'sumWinR', 'sumLossR']) into[k] += a[k];
}

function g(x, digits) {
    if (!Number.isFinite(x)) return null;
    return Number.isInteger(x) ? x : +x.toPrecision(digits);
}

// ---------------------------------------------------------------------------------------------

const CSV_DAY_COLS = ['atr14', 'trPrev', 'volPct', 'rvRatio', 'nr7', 'insideDay', 'er10', 'adx14', 'distSma200', 'trendUp', 'ret5', 'ret20', 'isMonthStart', 'isMonthEnd', 'isNfpDay'];
const CSV_HEADER = ['variant', 'symbol', 'split', 'signal_bar_utc', 'fill_bar_utc', 'exit_bar_utc', 'dir', 'kind', 'entry', 'exit', 'ref', 'risk', 'r', 'gross', 'cost', 'outcome', 'bars', 'mfeR', 'maeR', 'nights', 'fx_day', 'dow', ...CSV_DAY_COLS, 'tag'].join(',') + '\n';

function csvNum(x) {
    if (!Number.isFinite(x)) return '';
    return Number.isInteger(x) ? String(x) : String(+x.toPrecision(9));
}

function isoMin(ms) {
    return `${new Date(ms).toISOString().slice(0, 16)}Z`;
}

function csvText(s) {
    const t = String(s);
    return /[",\n]/.test(t) ? `"${t.replace(/"/g, '""')}"` : t;
}

function fmt(x, w, digits) {
    const s = Number.isFinite(x) ? x.toFixed(digits) : (x === Infinity ? 'inf' : '-');
    return s.padStart(w);
}

function main() {
    const args = parseArgs(process.argv.slice(2));
    if (args.help || !args.strategies || !args.symbols || args.strategies === true || args.symbols === true) {
        console.log(USAGE);
        process.exit(args.help ? 0 : 2);
    }
    const t0 = Date.now();
    const strategies = String(args.strategies).split(',').map((s) => s.trim()).filter(Boolean).map(loadStrategy);
    const symbols = resolveSymbols(String(args.symbols));
    const fromMs = parseDay(args.from, 'from') ?? -Infinity;
    const toDay = parseDay(args.to, 'to');
    const toMs = toDay === undefined ? Infinity : toDay + DAY_MS; // --to is inclusive
    // The test period is touched once, at the end, for the rules chosen on train and validation.
    if (toMs > stats.TEST_START && !args['unlock-test']) {
        throw new Error('the test period (2025-01-01 on) is locked: pass --to 2024-12-31, or --unlock-test for the one final run');
    }
    const spreadMult = args['spread-mult'] === undefined ? 1 : Number(args['spread-mult']);
    const rolloverMult = args['rollover-mult'] === undefined ? 5 : Number(args['rollover-mult']);
    if (!(spreadMult >= 0) || !(rolloverMult >= 0)) throw new Error('--spread-mult and --rollover-mult must be numbers >= 0');
    const dataDir = args.data && args.data !== true ? path.resolve(String(args.data)) : data.DATA_DIR;
    const outDir = resolveOut(args.out);
    const tradesFor = args.trades && args.trades !== true ? String(args.trades) : null;
    const tradesStrategy = tradesFor ? strategies.find((s) => s.id === tradesFor) : null;
    if (tradesFor && !tradesStrategy) throw new Error(`--trades ${tradesFor}: not one of --strategies`);
    if (tradesStrategy && !tradesStrategy.refExit) throw new Error(`--trades ${tradesFor}: the strategy has no refExit`);

    fs.mkdirSync(path.join(outDir, 'daily'), { recursive: true });
    console.log(`research run -> ${tidy(outDir)}`);
    console.log(`  strategies ${strategies.map((s) => s.id).join(',')} | symbols ${symbols.join(',')} | signals ${args.from || 'start'} .. ${args.to || 'end'} | spread x${spreadMult}, rollover x${rolloverMult}`);

    // variants, in a fixed order
    const variants = new Map();
    for (const st of strategies) {
        for (const p of st.grid) {
            const pkey = paramKey(st, p);
            for (const ex of st.exits) {
                const name = `${st.id}|${pkey}|${ex.id}`;
                if (variants.has(name)) throw new Error(`duplicate variant ${name}: give the strategy a key() that tells its params apart`);
                variants.set(name, { name, st, p, pkey, ex, pooled: { train: newAcc(), validation: newAcc(), test: newAcc() }, weeks: { train: 0, validation: 0, test: 0 }, daily: null, symbols: [] });
            }
        }
    }

    // FX days covered by the run (pooled daily series are indexed by FX day id)
    const nowMs = Date.now();
    const dayLo = time.fxDay(Math.max(fromMs, Date.UTC(2017, 0, 1))) - 1;
    const dayHi = time.fxDay(Math.min(toMs, nowMs + 2 * DAY_MS)) + 1;
    const nDays = dayHi - dayLo + 1;
    const hasDay = new Uint8Array(nDays);

    const summary = new CappedFile(path.join(outDir, 'summary.jsonl'));
    const tradesCsv = tradesStrategy ? new CappedFile(path.join(outDir, `trades-${tradesStrategy.id}.csv.gz`), { gzip: true, header: CSV_HEADER }) : null;
    const out = {};
    const perSymbol = [];

    for (const symbol of symbols) {
        const file = data.barFile(dataDir, symbol, 'M5');
        if (!file) { warnings.push(`no M5 file for ${symbol}`); continue; }
        const tSym = Date.now();
        const bars = data.loadBars(dataDir, symbol, 'M5');
        const n = bars.n;
        const ts = bars.ts;
        const days = data.fxDays(bars);
        const dayFeat = features.buildDayFeatures(bars, days);
        const dayOf = data.dayOfBar(days, n);
        const cost = costFor(symbol, { spreadMult, rolloverMult, table: args.costs === 'broker-avg' ? 'broker-avg' : undefined });
        const fx = data.barCalendar(bars).fx;
        const aggCache = new Map();
        const ctx = {
            symbol, bars, days, dayFeat, time, feat: features, cost, dayOf,
            agg(minutes) {
                let a = aggCache.get(minutes);
                if (!a) { a = data.aggregate(bars, minutes); aggCache.set(minutes, a); }
                return a;
            },
        };
        for (let k = 0; k < n; k++) {
            if (ts[k] < fromMs || ts[k] >= toMs) continue;
            const q = fx[k] - dayLo;
            if (q >= 0 && q < nDays) hasDay[q] = 1;
        }
        const tLoaded = Date.now();
        const dataEnd = ts[n - 1] + sim.BAR_MS;
        const weeksIn = (a, b) => {
            const lo = Math.max(a, fromMs, ts[0]);
            const hi = Math.min(b, toMs, dataEnd);
            return hi > lo ? (hi - lo) / WEEK_MS : 0;
        };
        const splitRange = { train: [-Infinity, stats.VALIDATION_START], validation: [stats.VALIDATION_START, stats.TEST_START], test: [stats.TEST_START, Infinity] };
        let nSignals = 0, nTrades = 0;

        for (const st of strategies) {
            if (Array.isArray(st.symbols) && !st.symbols.includes(symbol)) continue;
            for (const p of st.grid) {
                const pkey = paramKey(st, p);
                const raw = st.generate(ctx, p) || [];
                const sigs = [];
                for (const s of raw) {
                    if (!Number.isInteger(s.i) || s.i < 0 || s.i >= n) throw new Error(`strategy ${st.id} ${pkey} on ${symbol}: signal index ${s.i} is not a bar`);
                    if (ts[s.i] >= fromMs && ts[s.i] < toMs) sigs.push(s);
                }
                sigs.sort((a, b) => a.i - b.i);
                nSignals += sigs.length;
                for (const ex of st.exits) {
                    const v = variants.get(`${st.id}|${pkey}|${ex.id}`);
                    const accS = { train: newAcc(), validation: newAcc(), test: newAcc() };
                    const accY = new Map();
                    const writeCsv = tradesCsv && st === tradesStrategy && ex.id === st.refExit;
                    if (!v.daily) v.daily = new Float64Array(nDays);
                    let busyUntil = -1;
                    for (const s of sigs) {
                        const t = ts[s.i];
                        const split = stats.splitOf(t);
                        const year = new Date(t).getUTCFullYear();
                        let ay = accY.get(year);
                        if (!ay) { ay = newAcc(); accY.set(year, ay); }
                        const as = accS[split];
                        as.signals++; ay.signals++;
                        if (s.i < busyUntil) { as.busy++; ay.busy++; continue; }
                        let status;
                        try {
                            status = sim.simulateInto(out, bars, s, ex, cost);
                        } catch (e) {
                            e.message = `${v.name} on ${symbol}, signal at ${isoMin(t)}: ${e.message}`;
                            throw e;
                        }
                        if (status === sim.S_TRADE) {
                            addTrade(as, out.r); addTrade(ay, out.r);
                            nTrades++;
                            busyUntil = out.endI;
                            const q = fx[s.i] - dayLo;
                            // the pooled daily series feeds the pass rule: primary instruments only
                            // when the strategy says which those are (hold-out ones are reported apart)
                            if (q >= 0 && q < nDays && (!st.roleOf || st.roleOf(p, symbol) === 'primary')) v.daily[q] += out.r;
                            if (writeCsv) {
                                const d = dayOf[s.i];
                                const row = [
                                    csvText(v.name), symbol, split, isoMin(t), isoMin(ts[out.fillI]), isoMin(ts[out.exitI]), out.dir, s.kind,
                                    csvNum(out.entry), csvNum(out.exit), csvNum(out.ref), csvNum(out.risk), csvNum(out.r), csvNum(out.gross),
                                    csvNum(out.cost), out.outcome, out.bars, csvNum(out.mfeR), csvNum(out.maeR), out.nights,
                                    time.isoDate(days.id[d]), days.dow[d], ...CSV_DAY_COLS.map((k) => csvNum(dayFeat[k][d])),
                                    s.tag === undefined ? '' : csvText(s.tag),
                                ];
                                tradesCsv.write(`${row.join(',')}\n`);
                            }
                        } else if (status === sim.S_EXPIRED) {
                            as.expired++; ay.expired++;
                            busyUntil = out.endI;
                        } else if (status === sim.S_GAP) {
                            as.skipped++; ay.skipped++;
                        } else {
                            // the data ended first: the order or trade has no outcome yet
                            if (status === sim.S_END_OPEN) { as.fills++; ay.fills++; }
                            as.unresolved++; ay.unresolved++;
                            busyUntil = Infinity;
                        }
                    }
                    v.symbols.push(symbol);
                    for (const split of SPLITS) {
                        const wk = weeksIn(splitRange[split][0], splitRange[split][1]);
                        if (wk <= 0) continue;
                        const a = accS[split];
                        pool(v.pooled[split], a);
                        v.weeks[split] = Math.max(v.weeks[split], wk);
                        summary.write(`${JSON.stringify(rowOf(v.name, symbol, { split }, a, wk))}\n`);
                    }
                    const years = [...accY.keys()].sort((x, y) => x - y);
                    const y0 = new Date(Math.max(fromMs, ts[0])).getUTCFullYear();
                    const y1 = new Date(Math.min(toMs - 1, dataEnd - 1)).getUTCFullYear();
                    for (let y = y0; y <= y1; y++) if (!accY.has(y)) years.push(y);
                    years.sort((x, y) => x - y);
                    for (const y of years) {
                        const wk = weeksIn(Date.UTC(y, 0, 1), Date.UTC(y + 1, 0, 1));
                        if (wk <= 0) continue;
                        summary.write(`${JSON.stringify(rowOf(v.name, symbol, { year: y }, accY.get(y) || newAcc(), wk))}\n`);
                    }
                }
            }
        }
        summary.flush();
        const tDone = Date.now();
        perSymbol.push({ symbol, bars: n, days: days.n, loadMs: tLoaded - tSym, simMs: tDone - tLoaded, signals: nSignals, trades: nTrades });
        console.log(`  ${symbol}: ${n} bars, ${days.n} FX days, load+features ${tLoaded - tSym} ms, signals+simulation ${tDone - tLoaded} ms, ${nSignals} signals, ${nTrades} trades`);
    }
    summary.flush();
    if (tradesCsv) tradesCsv.flush();

    // pooled daily R per (variant, split), on the FX days present in the run
    const dayList = { train: [], validation: [], test: [] };
    for (let q = 0; q < nDays; q++) if (hasDay[q]) dayList[stats.splitOf((dayLo + q) * DAY_MS)].push(q);
    const daysJson = {};
    for (const split of SPLITS) if (dayList[split].length) daysJson[split] = dayList[split].map((q) => time.isoDate(dayLo + q));
    writeSmall(path.join(outDir, 'daily', '_days.json'), `${JSON.stringify(daysJson)}\n`);

    const report = [];
    for (const v of variants.values()) {
        if (!v.daily) continue;
        const series = {};
        const fileObj = { variant: v.name, symbols: v.symbols };
        for (const split of SPLITS) {
            if (!dayList[split].length) continue;
            const s = dayList[split].map((q) => v.daily[q]);
            series[split] = s;
            fileObj[split] = s.map((x) => (x === 0 ? 0 : +Math.fround(x).toPrecision(7)));
        }
        writeSmall(path.join(outDir, 'daily', `${v.name.replace(/\//g, '_')}.json`), `${JSON.stringify(fileObj)}\n`);
        for (const split of SPLITS) {
            const a = v.pooled[split];
            if (!series[split] || a.signals === 0) continue;
            const boot = stats.dayBlockBootstrap(series[split], { B: 2000, seed: 1 });
            report.push({ v, split, a, boot, ddDay: drawdown(series[split]), weeks: v.weeks[split] });
        }
    }
    for (const split of SPLITS) {
        const rows = report.filter((r) => r.split === split);
        const flags = stats.bhFdr(rows.map((r) => r.boot.p), 0.1);
        rows.forEach((r, k) => { r.fdr = flags[k]; });
    }

    const wall = Date.now() - t0;
    writeSmall(path.join(outDir, 'run.json'), `${JSON.stringify({
        started: new Date(t0).toISOString(),
        wallMs: wall,
        strategies: strategies.map((s) => s.id),
        symbols,
        from: args.from || null,
        to: args.to || null,
        spreadMult,
        rolloverMult,
        variants: variants.size,
        perSymbol,
        files: {
            summary: summary.files.map((f) => path.basename(f)),
            trades: tradesCsv ? tradesCsv.files.map((f) => path.basename(f)) : [],
        },
        warnings,
    }, null, 1)}\n`);

    printReport(report);
    for (const w of warnings) console.log(`WARNING: ${w}`);
    console.log(`files: ${tidy(outDir)}/summary.jsonl${summary.files.length > 1 ? ` (+${summary.files.length - 1} parts)` : ''}, daily/ (${report.length ? new Set(report.map((r) => r.v.name)).size : 0} variants)${tradesCsv ? `, ${path.basename(tradesCsv.base)}` : ''}, run.json`);
    console.log(`wall ${(wall / 1000).toFixed(1)} s`);
}

function rowOf(variant, symbol, period, a, weeks) {
    return {
        variant, symbol, ...period,
        signals: a.signals, n: a.n, fills: a.fills, expired: a.expired, busy: a.busy, skipped: a.skipped, unresolved: a.unresolved,
        wins: a.wins, sumR: g(a.sumR, 10), sumR2: g(a.sumR2, 10), sumWinR: g(a.sumWinR, 10), sumLossR: g(a.sumLossR, 10),
        maxDD: g(a.maxDD, 8), weeks: g(weeks, 6),
    };
}

function drawdown(series) {
    let cum = 0, peak = 0, dd = 0;
    for (const x of series) {
        cum += x;
        if (cum > peak) peak = cum;
        if (peak - cum > dd) dd = peak - cum;
    }
    return dd;
}

function printReport(report) {
    if (!report.length) { console.log('no signals'); return; }
    const w = Math.max(...report.map((r) => r.v.name.length), 7);
    console.log('');
    console.log(`${'variant'.padEnd(w)} ${'split'.padEnd(10)} ${'n'.padStart(5)} ${'exp'.padStart(4)} ${'busy'.padStart(4)} ${'skip'.padStart(4)} ${'win%'.padStart(5)} ${'meanR'.padStart(8)} ${'t'.padStart(6)} ${'sumR'.padStart(8)} ${'pf'.padStart(5)} ${'ddDay'.padStart(7)} ${'/wk'.padStart(5)}  ${'boot mean/day [95%]'.padEnd(30)} ${'p'.padStart(6)} fdr`);
    for (const r of report) {
        const a = r.a;
        const mean = a.n ? a.sumR / a.n : NaN;
        const sd = a.n > 1 ? Math.sqrt(Math.max(0, (a.sumR2 - a.n * mean * mean) / (a.n - 1))) : NaN;
        const t = sd > 0 ? mean / (sd / Math.sqrt(a.n)) : NaN;
        const pf = a.sumLossR < 0 ? a.sumWinR / -a.sumLossR : (a.sumWinR > 0 ? Infinity : NaN);
        const boot = `${fmt(r.boot.mean, 8, 4)} [${fmt(r.boot.lo, 8, 4)},${fmt(r.boot.hi, 8, 4)}]`;
        console.log(`${r.v.name.padEnd(w)} ${r.split.padEnd(10)} ${String(a.n).padStart(5)} ${String(a.expired).padStart(4)} ${String(a.busy).padStart(4)} ${String(a.skipped).padStart(4)} ${fmt(a.n ? (100 * a.wins) / a.n : NaN, 5, 1)} ${fmt(mean, 8, 4)} ${fmt(t, 6, 2)} ${fmt(a.sumR, 8, 2)} ${fmt(pf, 5, 2)} ${fmt(r.ddDay, 7, 2)} ${fmt(r.weeks > 0 ? a.n / r.weeks : NaN, 5, 2)}  ${boot.padEnd(30)} ${fmt(r.boot.p, 6, 4)} ${r.fdr ? 'yes' : 'no'}`);
    }
}

// messages may quote a path anywhere in the text: never print the home folder itself
function scrub(text) {
    const home = os.homedir();
    return home ? String(text).split(home).join('~') : String(text);
}

try {
    main();
} catch (e) {
    console.error(`run.js: ${scrub(e && e.stack ? e.stack : e)}`);
    process.exit(1);
}
