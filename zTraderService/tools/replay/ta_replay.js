/**
 * Replays the real TA engine (dist/gold/analysis/gold-ta.service) over broker history, round by
 * round, the way the live loop calls it: same series sizes, same indicators, same session gate,
 * the clock pinned to each round. Every signal becomes an order that is filled and managed on the
 * 5-minute bars with the bot's own rules (STOP sent at market when price is through it, expiry,
 * breakeven at +1R, trail from +1.5R, a scalp flat at 16:50 New York on its opening day, one working
 * order per mode, the first range break per side per day). No AI, no companions (their series are not replayed, so the companion veto and its
 * ±1 confidence never fire) and no risk budget: this measures the entry rules alone.
 *
 *   python3 -I tools/replay/fetch_history.py /tmp/zt-hist 12     # broker bars, once
 *   npm run build:api
 *   node tools/replay/ta_replay.js /tmp/zt-hist [options]
 *
 * Options:
 *   --modes scalp,intraday,swing,position   --symbols EURUSD,GBPUSD,USDJPY,XAUUSD
 *   --from 2026-01-01 --to 2026-06-30       (UTC dates; default = everything the M5 file covers)
 *   --all-modes                             also replay modes the instrument has switched off
 *   --tune key=value,key=value              override TA_TUNING fields (see gold-ta.service.ts)
 *   --scalp-windows 120-300,480-660         session overrides, minutes of the New York day
 *   --intraday-window 150-420
 *   --min-confidence 6   --cooldown-bars 1
 *   --scalp-flat 16:50                      New York time of the scalp time exit, as GOLD_SCALP_FLAT_ET (off = none)
 *   --max-open 4                            positions one mode may hold at once on an instrument. Default 1: a round is
 *                                           skipped while a position of the mode is open. The live loop has no such
 *                                           rule, only the exposure cap and the 3-pip duplicate guard: 4 with the
 *                                           Balanced profile. With more than 1 the duplicate guard is replayed too.
 *   --cancel-stale swing,position           as GOLD_CANCEL_STALE: in these modes a round in which the rule ran and no
 *                                           longer proposes the working order's trade cancels that order
 *   --max-wait swing=360                    as GOLD_MAX_WAIT_MIN_<MODE>: minutes a setup may wait for its fill, counted
 *                                           from the first round of an unbroken run that proposed the same side at the
 *                                           same level; after that its order is cancelled and it is not sent again
 *   --exit swing=0.5:2,intraday=0.5:1       as GOLD_EXIT_<MODE>: orders of that mode go out with the target at 0.5x and
 *                                           the stop at 2x the rule's stop distance (default: the rule's own levels).
 *                                           R is then counted on the stop really used, as the lot size is
 *   --base 1h                               step and fill on 1h bars instead of 5m (swing / position:
 *                                           the 1h history goes back years, the 5m history one year)
 *   --rr swing=1.5,position=2               override a mode's minimum R:R
 *   --clone AUDUSD=EURUSD,EURJPY=USDJPY     replay a pair the bot has no profile for with another
 *                                           pair's rules (does the rule hold on pairs it was not tuned on?)
 *   --out trades.jsonl                      one line per order (signal, fill, exit, R)
 *   --reasons 12                            how many NO_TRADE reasons to list per mode
 *
 * Costs: the spread of the DEMO feed plus the commission seen in the trade ledger (0.006% of the
 * price per round trip). Bars are bid prices: buys fill and sells exit at bid + spread.
 * Results are in R (multiples of the initial risk).
 */
const fs = require('fs');
const path = require('path');
const zlib = require('zlib');

const ROOT = path.resolve(__dirname, '..', '..');
const ta_mod = require(path.join(ROOT, 'dist/gold/analysis/gold-ta.service'));
const { GoldTaService } = ta_mod;
const { enrich } = require(path.join(ROOT, 'dist/gold/domain/indicators'));
const { INSTRUMENTS, seriesKey } = require(path.join(ROOT, 'dist/gold/domain/instruments'));
const { sessionBlock } = require(path.join(ROOT, 'dist/gold/domain/session-gate'));
const { etParts } = require(path.join(ROOT, 'dist/gold/domain/market-hours'));
const { INTERVAL_MS } = require(path.join(ROOT, 'dist/gold/domain/gold-modes'));
const { isRangeBreak } = require(path.join(ROOT, 'dist/gold/ai/range-break-rules'));
const { parseFlatTime, scalpFlatAt } = require(path.join(ROOT, 'dist/gold/domain/time-exit'));
const { parseExitShape, shapedLevels } = require(path.join(ROOT, 'dist/gold/domain/exit-shape'));

// ---------- arguments ----------
const argv = process.argv.slice(2);
const HIST = argv[0];
if (!HIST || HIST.startsWith('--')) {
    console.error('usage: node tools/replay/ta_replay.js <history-dir> [options] — see the header of this file');
    process.exit(2);
}
const opt = (name, dflt) => {
    const i = argv.indexOf(`--${name}`);
    return i < 0 ? dflt : argv[i + 1];
};
const flag = (name) => argv.includes(`--${name}`);
const MODES = opt('modes', 'scalp,intraday,swing,position').split(',');
const SYMBOLS = opt('symbols', 'EURUSD,GBPUSD,USDJPY,XAUUSD').split(',');
const FROM = opt('from') ? Date.parse(`${opt('from')}T00:00:00Z`) : -Infinity;
const TO = opt('to') ? Date.parse(`${opt('to')}T23:59:59Z`) : Infinity;
const MIN_CONF = parseInt(opt('min-confidence', '6'), 10);
const COOLDOWN_BARS = parseInt(opt('cooldown-bars', '1'), 10);
const SCALP_FLAT = parseFlatTime(opt('scalp-flat', '16:50'));
const EXIT = Object.fromEntries(
    (opt('exit', '') || '')
        .split(',')
        .filter(Boolean)
        .map((kv) => kv.split('='))
        .map(([k, v]) => {
            const shape = parseExitShape(v);
            if (!shape) throw new Error(`--exit ${k}=${v}: expected <target>:<stop>, e.g. 0.5:2`);
            return [k, shape];
        }),
);
const MAX_OPEN = parseInt(opt('max-open', '1'), 10);
const CANCEL_STALE = new Set((opt('cancel-stale', '') || '').split(',').filter(Boolean));
const MAX_WAIT = Object.fromEntries(
    (opt('max-wait', '') || '')
        .split(',')
        .filter(Boolean)
        .map((kv) => kv.split('='))
        .map(([k, v]) => [k, Number(v) * 60_000]),
);
const DUPLICATE_PIPS = 3; // as in gold-automate.service: the same side this close to an open position is the same setup
const N_REASONS = parseInt(opt('reasons', '10'), 10);
const OUT = opt('out');
const QUIET = flag('quiet');
const BASE = opt('base', '5m');
const RR = Object.fromEntries((opt('rr', '') || '').split(',').filter(Boolean).map((kv) => kv.split('=')).map(([k, v]) => [k, Number(v)]));

if (opt('tune')) {
    if (!ta_mod.TA_TUNING) throw new Error('this build has no TA_TUNING — rebuild the API');
    for (const kv of opt('tune').split(',')) {
        const [k, v] = kv.split('=');
        if (!(k in ta_mod.TA_TUNING)) throw new Error(`unknown tuning key ${k}`);
        ta_mod.TA_TUNING[k] = v === 'true' ? true : v === 'false' ? false : Number(v);
    }
}
for (const kv of (opt('clone', '') || '').split(',').filter(Boolean)) {
    const [name, like] = kv.split('=');
    const base = INSTRUMENTS[like];
    const modes = {};
    for (const [m, spec] of Object.entries(base.modes)) {
        modes[m] = { ...spec, sets: spec.sets.map((x) => (x.symbol === base.key ? { ...x, symbol: name } : x)) };
    }
    INSTRUMENTS[name] = { ...base, key: name, symbolName: name, tradableModes: undefined, session: { ...base.session }, modes };
}
const windows = (s) => s.split(',').map((w) => w.split('-').map(Number));
for (const s of SYMBOLS) {
    const p = INSTRUMENTS[s];
    if (opt('scalp-windows')) p.session.scalpWindows = windows(opt('scalp-windows'));
    if (opt('intraday-window')) p.session.intradayWindow = windows(opt('intraday-window'))[0];
}

const TF_FILE = { '5m': 'M5', '15m': 'M15', '30m': 'M30', '1h': 'H1', '4h': 'H4', '1d': 'D1', '1w': 'W1' };
const PERIOD_MIN = { scalp: 5, intraday: 15, swing: 60, position: 1440 };
const OFFSET_MS = { scalp: 10_000, intraday: 15_000, swing: 20_000, position: 0 };
const SPREAD = {
    EURUSD: 0.00002,
    GBPUSD: 0.00003,
    USDJPY: 0.003,
    XAUUSD: 0.15,
    // pairs without a profile (--clone): typical raw spreads of the same feed
    AUDUSD: 0.00003,
    NZDUSD: 0.00005,
    USDCAD: 0.00004,
    USDCHF: 0.00004,
    EURGBP: 0.00004,
    EURJPY: 0.006,
    GBPJPY: 0.01,
};
const COMMISSION = 0.00006; // of the price, per round trip (trade ledger: ~6.6 USD per 100k EURUSD)
const M5 = INTERVAL_MS[BASE]; // duration of the bars the replay steps and fills on

const ta = new GoldTaService();
ta.logger = { log() {}, warn() {}, error() {}, debug() {} };

// ---------- data ----------
function load(symbol, tf) {
    // <SYMBOL>_<TF>.json (fetch_history.py) or <SYMBOL>_<TF>.json.gz (tools/research/fetch_deep.py)
    const file = path.join(HIST, `${symbol}_${TF_FILE[tf]}.json`);
    const text = fs.existsSync(file) ? fs.readFileSync(file, 'utf8') : zlib.gunzipSync(fs.readFileSync(`${file}.gz`)).toString('utf8');
    const rows = JSON.parse(text);
    return rows.map((r) => ({ ts: r[0], open: r[1], high: r[2], low: r[3], close: r[4], volume: r[5] || 0 }));
}
/** last index with bars[i].ts <= t, or -1 */
function lastAtOrBefore(bars, t) {
    let lo = 0;
    let hi = bars.length - 1;
    let ans = -1;
    while (lo <= hi) {
        const mid = (lo + hi) >> 1;
        if (bars[mid].ts <= t) {
            ans = mid;
            lo = mid + 1;
        } else hi = mid - 1;
    }
    return ans;
}

/** the series the live builder would hand to the TA at time t: closed bars + the forming one */
function seriesAt(data, tf, nBars, t) {
    const bars = data[tf];
    const dur = INTERVAL_MS[tf];
    const i = lastAtOrBefore(bars, t);
    if (i < 0) return [];
    const formingOpen = bars[i].ts + dur > t;
    const lastClosed = formingOpen ? i - 1 : i;
    const out = bars.slice(Math.max(0, lastClosed - nBars + 2), lastClosed + 1);
    if (formingOpen) {
        // rebuild the forming bar from the 5m bars that have closed inside it so far
        const m5 = data[BASE];
        const f = { ts: bars[i].ts, open: bars[i].open, high: bars[i].open, low: bars[i].open, close: bars[i].open, volume: 0 };
        let k = lastAtOrBefore(m5, bars[i].ts - 1) + 1;
        let first = true;
        for (; k < m5.length && m5[k].ts + M5 <= t; k++) {
            const b = m5[k];
            if (first) {
                f.open = b.open;
                f.high = b.high;
                f.low = b.low;
                first = false;
            }
            f.high = Math.max(f.high, b.high);
            f.low = Math.min(f.low, b.low);
            f.close = b.close;
            f.volume += b.volume;
        }
        if (first && tf === BASE) f.volume = 0;
        out.push(f);
    }
    return out;
}

// ---------- order + position simulation on 5m bid bars ----------
function costOf(symbol, price) {
    return SPREAD[symbol] + COMMISSION * price;
}
/** when a position filled at fillTs is closed for time (live: timeExit() in gold-automate.service); null = never */
function flatTime(mode, fillTs) {
    return mode === 'scalp' && SCALP_FLAT != null ? scalpFlatAt(fillTs, SCALP_FLAT) : null;
}

/**
 * Advance one working order / open position through one closed 5m bar.
 * Returns a closed trade record when the order ends on this bar, otherwise null.
 */
function step(o, bar, symbol) {
    const sp = SPREAD[symbol];
    const buy = o.dir > 0;
    if (o.state === 'pending') {
        if (bar.ts >= o.expires) return { ...o, outcome: 'expired', r: 0, exitTs: bar.ts };
        const hit =
            o.kind === 'STOP'
                ? buy
                    ? bar.high + sp >= o.entry
                    : bar.low <= o.entry
                : buy
                  ? bar.low + sp <= o.entry
                  : bar.high >= o.entry;
        if (!hit) return null;
        o.state = 'open';
        o.fillTs = bar.ts;
        o.flatAt = flatTime(o.mode, o.fillTs);
        o.stop = o.sl;
        o.be = false;
        // the fill bar can also run the stop (order inside the bar unknown: count it as the loss)
        const slHitNow = buy ? bar.low <= o.stop : bar.high + sp >= o.stop;
        if (slHitNow) return close(o, o.stop, 'sl', bar.ts, symbol);
        return null;
    }
    // the time exit fell in a gap of the data: out at the first price after it
    if (o.flatAt != null && bar.ts >= o.flatAt) return close(o, buy ? bar.open : bar.open + sp, 'time', bar.ts, symbol);
    const slHit = buy ? bar.low <= o.stop : bar.high + sp >= o.stop;
    if (slHit) return close(o, o.stop, o.be ? (o.stop === o.beStop ? 'be' : 'trail') : 'sl', bar.ts, symbol);
    const tpHit = buy ? bar.high >= o.tp : bar.low + sp <= o.tp;
    if (tpHit) return close(o, o.tp, 'tp', bar.ts, symbol);
    // time exit: flat at the close of the bar that ends at it (sells buy back at the ask)
    if (o.flatAt != null && bar.ts + M5 >= o.flatAt) return close(o, buy ? bar.close : bar.close + sp, 'time', bar.ts, symbol);
    // management, as manageOpenPositions(): +1R → stop to entry +0.1R · from +1.5R trail 0.75R behind
    const best = buy ? bar.high : bar.low + sp;
    const progress = (o.dir * (best - o.entry)) / o.risk;
    if (progress >= 1 && !o.be) {
        o.be = true;
        o.beStop = o.entry + o.dir * 0.1 * o.risk;
        o.stop = o.beStop;
    }
    if (progress >= 1.5 && o.be) {
        const trail = best - o.dir * 0.75 * o.risk;
        if (o.dir * (trail - o.stop) >= 0.25 * o.risk) o.stop = trail;
    }
    return null;
}
function close(o, px, outcome, ts, symbol) {
    const r = (o.dir * (px - o.entry) - costOf(symbol, o.entry)) / o.risk;
    return { ...o, outcome, r, exitTs: ts, exitPx: px };
}

// ---------- one instrument × one mode ----------
function replay(symbol, mode, data, sink) {
    const p = INSTRUMENTS[symbol];
    const spec = p.modes[mode];
    const sets = spec.sets.filter((s) => s.symbol === p.key);
    const m5 = data[BASE];
    const period = PERIOD_MIN[mode] * 60_000;
    const stats = { rounds: 0, gated: 0, reasons: new Map(), signals: 0, lowConf: 0, busy: 0, cooldown: 0, laterBreak: 0, chased: 0, duplicate: 0, cancelled: 0, waited: 0 };
    // the setup the rule is proposing now: side, level and the first round of the unbroken run (live: setupAge())
    let setup = null;
    // the rule ran and does not propose the working order's trade any more: the order goes (live: cancelStale())
    const dropStale = (t) => {
        if (!order || !CANCEL_STALE.has(mode)) return;
        trades.push({ ...order, outcome: 'cancelled', r: 0, exitTs: t });
        order = null;
        stats.cancelled++;
    };
    const count = (m, k) => m.set(k, (m.get(k) ?? 0) + 1);
    const trades = [];
    let order = null; // the working order of this mode; once filled it moves to `positions`
    const positions = [];
    let lossUntil = 0;
    const breakDay = new Map();
    const realNow = Date.now;

    const start = Math.max(FROM, m5[0].ts + 30 * 86_400_000);
    for (let k = lastAtOrBefore(m5, start); k < m5.length; k++) {
        if (k < 0) continue;
        const bar = m5[k];
        const T = bar.ts + M5; // this bar has just closed
        if (T > TO) break;

        for (let i = 0; i < positions.length; i++) {
            const done = step(positions[i], bar, symbol);
            if (done) {
                trades.push(done);
                if (done.outcome === 'sl') lossUntil = T + COOLDOWN_BARS * period;
                positions.splice(i--, 1);
            }
        }
        if (order) {
            const done = step(order, bar, symbol);
            if (done) {
                trades.push(done);
                if (done.outcome === 'sl') lossUntil = T + COOLDOWN_BARS * period;
                order = null;
            } else if (order.state === 'open') {
                positions.push(order);
                order = null;
            }
        }

        const due =
            mode === 'position'
                ? T % 86_400_000 === (BASE === '5m' ? 22 * 3_600_000 + 10 * 60_000 : 23 * 3_600_000)
                : T % period === 0;
        if (!due) continue;
        const t = T + OFFSET_MS[mode];
        const et = etParts(new Date(t));
        if (sessionBlock(mode, p.session, et.min, et.dow)) {
            stats.gated++;
            continue;
        }
        stats.rounds++;
        if (positions.length >= MAX_OPEN) {
            stats.busy++;
            continue;
        }
        if (t < lossUntil) {
            stats.cooldown++;
            continue;
        }

        const series = {};
        for (const s of sets) series[seriesKey(p, s.tf)] = enrich(seriesAt(data, s.tf, s.nBars, t));
        Date.now = () => t;
        let d;
        try {
            d = ta.analyze(mode, series, { rrMin: RR[mode] ?? spec.rrMin, sizeCap: null, profile: p });
        } finally {
            Date.now = realNow;
        }
        if (d.order_type === 'NO_TRADE') {
            count(stats.reasons, d.reason.replace(/-?\d+(\.\d+)?/g, 'N').slice(0, 110));
            dropStale(t);
            setup = null;
            continue;
        }
        stats.signals++;
        if (d.confidence < MIN_CONF) {
            stats.lowConf++;
            dropStale(t);
            setup = null;
            continue;
        }
        const dir = d.order_type.startsWith('BUY') ? 1 : -1;
        if (order && order.dir !== dir) dropStale(t); // the rule now proposes the other side
        // the same side at the same level as the round before = the same setup, growing older
        if (!setup || setup.dir !== dir || Math.abs(setup.entry - d.entry) > DUPLICATE_PIPS * p.pip) {
            setup = { dir, entry: d.entry, since: t };
        }
        const waitCap = MAX_WAIT[mode];
        if (waitCap && t - setup.since >= waitCap) {
            // it has waited its time without filling: the order goes and the setup is not sent again
            if (order) {
                trades.push({ ...order, outcome: 'waited', r: 0, exitTs: t });
                order = null;
            }
            stats.waited++;
            continue;
        }
        if (isRangeBreak(d.playbook_ref)) {
            const key = `${dir}:${new Date(t).toISOString().slice(0, 10)}`;
            if (breakDay.has(key)) {
                stats.laterBreak++;
                continue;
            }
            breakDay.set(key, t);
        }
        // placeOrder(): a new round replaces the working order of this mode
        const sp = SPREAD[symbol];
        const px = bar.close; // newest bid
        const kind = d.order_type.endsWith('STOP') ? 'STOP' : 'LIMIT';
        let entry = d.entry;
        let state = 'pending';
        const through = kind === 'STOP' ? (dir > 0 ? px + sp - entry : entry - px) : dir > 0 ? entry - (px + sp) : px - entry;
        if (through >= 0) {
            if (kind === 'STOP' && through > 0.25 * Math.abs(d.entry - d.sl)) {
                stats.chased++;
                continue;
            }
            entry = dir > 0 ? px + sp : px; // sent at market
            state = 'open';
        }
        const ruleRisk = dir * (entry - d.sl);
        if (ruleRisk <= 0) continue;
        if (positions.some((x) => x.dir === dir && Math.abs(x.entry - entry) <= DUPLICATE_PIPS * p.pip)) {
            stats.duplicate++;
            continue;
        }
        // placeOrder(): the exit shape of the mode, if one is set (domain/exit-shape.ts)
        const shaped = EXIT[mode] ? shapedLevels(entry, d.sl, EXIT[mode]) : null;
        const sl = shaped ? shaped.sl : d.sl;
        const tp = shaped ? shaped.tp : d.tp1;
        const risk = dir * (entry - sl);
        if (order) trades.push({ ...order, outcome: 'replaced', r: 0, exitTs: t });
        order = {
            symbol,
            mode,
            playbook: d.playbook_ref,
            dir,
            kind,
            state,
            entry,
            sl,
            tp,
            risk,
            rr: d.rr_tp1,
            confidence: d.confidence,
            size: d.size, // the rule's size (full / half / quarter): the lot size follows it
            signalTs: t,
            setupTs: setup.since, // first round of the run that proposed this setup
            expires: Math.min(
                d.valid_until_utc ? Date.parse(d.valid_until_utc) : t + 2 * 3_600_000,
                waitCap ? setup.since + waitCap : Infinity,
            ),
            reason: d.reason,
        };
        if (state === 'open') {
            order.fillTs = t;
            order.flatAt = flatTime(mode, t);
            order.stop = sl;
            order.be = false;
            positions.push(order);
            order = null;
        }
    }
    for (const tr of trades) sink(tr);
    return { stats, trades };
}

// ---------- report ----------
const FILLED = new Set(['tp', 'sl', 'be', 'trail', 'time']);
function line(label, trades, weeks) {
    const f = trades.filter((t) => FILLED.has(t.outcome));
    const n = (o) => f.filter((t) => t.outcome === o).length;
    const sum = f.reduce((a, t) => a + t.r, 0);
    const wins = f.filter((t) => t.r > 0.05).length;
    const mean = f.length ? sum / f.length : 0;
    const sd = f.length > 1 ? Math.sqrt(f.reduce((a, t) => a + (t.r - mean) ** 2, 0) / (f.length - 1)) : 0;
    const tstat = f.length > 1 && sd > 0 ? mean / (sd / Math.sqrt(f.length)) : 0;
    return (
        `${label.padEnd(26)} orders ${String(trades.length).padStart(4)} fills ${String(f.length).padStart(4)}` +
        ` (${(f.length / weeks).toFixed(1)}/wk) TP ${n('tp')} SL ${n('sl')} BE ${n('be')} trail ${n('trail')} time ${n('time')}` +
        ` | win ${f.length ? ((100 * wins) / f.length).toFixed(0) : 0}% | ${sum >= 0 ? '+' : ''}${sum.toFixed(1)}R` +
        ` avg ${mean >= 0 ? '+' : ''}${mean.toFixed(2)}R t=${tstat.toFixed(1)}`
    );
}

const out = OUT ? fs.createWriteStream(OUT) : null;
const all = [];
for (const mode of MODES) {
    const perMode = [];
    const reasons = new Map();
    const agg = { rounds: 0, gated: 0, signals: 0, lowConf: 0, busy: 0, cooldown: 0, laterBreak: 0, chased: 0, duplicate: 0, cancelled: 0, waited: 0 };
    let weeks = 0;
    for (const symbol of SYMBOLS) {
        const p = INSTRUMENTS[symbol];
        if (!flag('all-modes') && p.tradableModes && !p.tradableModes.includes(mode)) continue;
        const data = {};
        for (const s of p.modes[mode].sets.filter((x) => x.symbol === p.key)) data[s.tf] = load(symbol, s.tf);
        if (!data[BASE]) data[BASE] = load(symbol, BASE);
        const m5 = data[BASE];
        const a = Math.max(FROM, m5[0].ts + 30 * 86_400_000);
        const b = Math.min(TO, m5[m5.length - 1].ts);
        weeks = Math.max(weeks, (b - a) / (7 * 86_400_000));
        const { stats, trades } = replay(symbol, mode, data, (t) => out?.write(JSON.stringify(t) + '\n'));
        for (const k of Object.keys(agg)) agg[k] += stats[k];
        for (const [r, n] of stats.reasons) reasons.set(r, (reasons.get(r) ?? 0) + n);
        for (const tr of trades) perMode.push(tr); // not push(...trades): a long run exceeds the argument limit
        if (!QUIET) console.log('  ' + line(`${mode} ${symbol}`, trades, weeks));
    }
    for (const tr of perMode) all.push(tr);
    console.log(line(`== ${mode} (all)`, perMode, weeks));
    for (const pb of [...new Set(perMode.map((t) => t.playbook))].sort()) {
        console.log('  ' + line(`   ${pb}`, perMode.filter((t) => t.playbook === pb), weeks));
    }
    if (!QUIET) {
        console.log(
            `   rounds ${agg.rounds} (gated out ${agg.gated}) · TA signals ${agg.signals} · below min confidence ${agg.lowConf}` +
                ` · later break same side ${agg.laterBreak} · not chased ${agg.chased} · position open ${agg.busy} · cooldown ${agg.cooldown} · duplicate ${agg.duplicate} · cancelled stale ${agg.cancelled} · waited too long ${agg.waited}`,
        );
        const noTrade = [...reasons.values()].reduce((a, b) => a + b, 0);
        for (const [r, n] of [...reasons].sort((a, b) => b[1] - a[1]).slice(0, N_REASONS)) {
            console.log(`   ${String(n).padStart(6)} ${((100 * n) / noTrade).toFixed(0).padStart(3)}%  ${r}`);
        }
    }
}
out?.end();
