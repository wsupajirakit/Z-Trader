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
 *   --tune key=value,key=value              override TA_TUNING fields (see gold-ta.service.ts); the range intraday
 *                                           breaks: intradayRangeClock=ny,intradayRangeEndMin=540,intradayRangeHours=6
 *   --scalp-windows 120-300,480-660         session overrides, minutes of the New York day
 *   --intraday-window 150-420
 *   --sessions london,new-york-open         as GOLD_INTRADAY_SESSIONS: the intraday sessions traded (domain/intraday-sessions.ts);
 *                                           each breaks its own range in its own hours. Left out = the rule on TA_TUNING
 *   --overlap classic|first|last|both       who trades a minute two sessions cover (default classic, as the loop;
 *                                           both = each is looked at, one break per side between them)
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
 *   --review gave_back=tight                one fixed answer at one moment of the trade review of an open position
 *                                           (addendum U): moments near_stop, weekend, day_end, near_target, gave_back,
 *                                           profit_1r, stalled, opposite_signal, found by the live positionTrigger() at
 *                                           every 5m close; answers close | tight (stop 0.25R behind the price) |
 *                                           half (stop at half the open profit) | lock (stop to entry +0.1R)
 *   --manage ratchet50                      what the stop of an open intraday or swing position does (addendum R):
 *                                           current (default: +1R locks entry +0.1R, from +1.5R it trails 0.75R),
 *                                           ratchet50 (from +1R the stop sits at half the best open profit),
 *                                           ratchet50-early (the same from +0.5R), near-target (current, and from 80%
 *                                           of the way to the target it trails 0.25R), stall-6h (current, and a
 *                                           position still on its first stop six hours after the fill is closed),
 *                                           day-flat (current, and an intraday position is flat at 16:50 New York)
 *   --cancel-target-first swing             in these modes a waiting LIMIT order goes when the market reaches its
 *                                           target before it fills, and that setup is not sent again
 *   --drop-far swing=1.5                    research (addendum T): at a round, a setup whose LIMIT entry is more than
 *                                           that many stop distances (the rule's entry to its stop) from the last
 *                                           close is dropped: its order goes and it is not sent again for as long as
 *                                           the rule keeps proposing that setup
 *   --day-trend XAUUSD=60                   as GOLD_DAY_TREND (addendum S; the bot's own rule, domain/day-trend.ts).
 *                                           The replay has it only when it is given: the bot's default since 15 Dec
 *                                           2026 is XAUUSD=60, so pass that to replay intraday gold as the bot
 *                                           trades it, and leave it out to repeat an earlier run. On
 *                                           that instrument an intraday trade is taken only on the side of the change of
 *                                           the daily close over that many finished daily bars (<SYMBOL>_D1; a bar is
 *                                           finished 24 hours after its open). The other side, and a round with no such
 *                                           change known, is a round without a proposal
 *   --only-side XAUUSD.london=sell,XAUUSD.new-york-open=buy
 *                                           research (addendum S): on that instrument the break of that session
 *                                           (--sessions) is traded on that side only; the other side is not proposed
 *   --exit swing=0.5:2,intraday=0.5:1       as GOLD_EXIT_<MODE>: orders of that mode go out with the target at 0.5x and
 *                                           the stop at 2x the rule's stop distance (default: the rule's own levels).
 *                                           R is then counted on the stop really used, as the lot size is
 *   --base 1h                               step and fill on 1h bars instead of 5m (swing / position:
 *                                           the 1h history goes back years, the 5m history one year)
 *   --rr swing=1.5,position=2               override a mode's minimum R:R
 *   --clone AUDUSD=EURUSD,EURJPY=USDJPY     replay a pair the bot has no profile for with another
 *                                           pair's rules (does the rule hold on pairs it was not tuned on?)
 *           US500=XAUUSD:1:0.1              ... with a price format of its own (addendum V): decimals and pip
 *                                           (the pip is the duplicate guard's). The round-number adjustment of
 *                                           stops and targets is then off: the base's figures are not this market's
 *   --built-series                          research (addendum V): the 15m and 30m series are built from the 5m
 *                                           bars and the 4h series from the 1h bars (4h bars start at 17:00 New
 *                                           York, as the broker's) even where the history has the file. Without it
 *                                           a series is built only where there is no file
 *   --check-built EURUSD                    prints how the built series compare with the broker's files, and stops
 *   --spread-x 2                            research: every spread times this (the spreads of the instruments
 *                                           without a profile are assumed, tools/research/lib/costs.js)
 *   --out trades.jsonl                      one line per order (signal, fill, exit, R)
 *   --accounts accounts.json                the account mode (below) instead of the report per mode
 *   --accounts-out summary.json             its figures as JSON     --accounts-trades <dir>   its orders, one file each
 *   --reasons 12                            how many NO_TRADE reasons to list per mode
 *
 * Costs: the spread of the DEMO feed plus the commission seen in the trade ledger (0.006% of the
 * price per round trip). Bars are bid prices: buys fill and sells exit at bid + spread.
 * Results are in R (multiples of the initial risk).
 *
 * The account mode (--accounts, addendum N of tools/research/plan.md). The file is a list of
 *   { "name", "start": 50, "budget": 5, "slots": 3, "per_instrument": 1, "modes": [..], "symbols": [..],
 *     "lot": "round-up" (optional: the bot's lot rounding before 8 Dec 2026), "windows": false (optional) }
 * and each entry is replayed with its instruments and modes together, bar by bar, under the loop's own
 * guards in the loop's order. Before the rule runs: exposures on the instrument (open positions and
 * waiting orders, all modes) against per_instrument, exposures in total against slots, the account
 * floor (20% of the start) and the daily stop (three budgets lost in a UTC day). After the rule: the
 * risk budget, with the bot's lot function (dist/gold/domain/lot-size): a trade whose lot risks more
 * than 1.2 x the budget is skipped, and its break is used up for the day as in the loop. A round that
 * found the slots full has not run the rule, so its break is still there for a later round. 0 switches
 * a limit off. Each account is replayed once over the whole history with no balance behind it (fills
 * a week, weekdays without a fill) and once per one-year window from every month's first day, March
 * 2018 to December 2025, with the balance (doubled, below the start, fell below the floor).
 * What is open when a window ends runs to its exit. No AI here either.
 */
const fs = require('fs');
const path = require('path');
const zlib = require('zlib');

const ROOT = path.resolve(__dirname, '..', '..');
const ta_mod = require(path.join(ROOT, 'dist/gold/analysis/gold-ta.service'));
const { GoldTaService } = ta_mod;
const { enrich } = require(path.join(ROOT, 'dist/gold/domain/indicators'));
const { INSTRUMENTS, seriesKey, usdPerUnitMovePerLot } = require(path.join(ROOT, 'dist/gold/domain/instruments'));
const { orderLots } = require(path.join(ROOT, 'dist/gold/domain/lot-size'));
const { sessionBlock } = require(path.join(ROOT, 'dist/gold/domain/session-gate'));
const sessions_mod = require(path.join(ROOT, 'dist/gold/domain/intraday-sessions'));
const { etParts, inRollover } = require(path.join(ROOT, 'dist/gold/domain/market-hours'));
const { positionTrigger, POSITION_TRIGGERS, REVIEW_LIMITS } = require(path.join(ROOT, 'dist/gold/domain/trade-review'));
const { INTERVAL_MS } = require(path.join(ROOT, 'dist/gold/domain/gold-modes'));
const { isRangeBreak } = require(path.join(ROOT, 'dist/gold/ai/range-break-rules'));
const { parseFlatTime, scalpFlatAt } = require(path.join(ROOT, 'dist/gold/domain/time-exit'));
const { parseExitShape, shapedLevels } = require(path.join(ROOT, 'dist/gold/domain/exit-shape'));
const { dayTrendSide } = require(path.join(ROOT, 'dist/gold/domain/day-trend'));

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
const MANAGE_RULES = ['current', 'ratchet50', 'ratchet50-early', 'near-target', 'stall-6h', 'day-flat'];
const MANAGE = opt('manage', 'current');
if (!MANAGE_RULES.includes(MANAGE)) throw new Error(`--manage ${MANAGE}: expected ${MANAGE_RULES.join(', ')}`);
const RATCHET_FROM = MANAGE === 'ratchet50' ? 1 : MANAGE === 'ratchet50-early' ? 0.5 : null; // open profit (R) from which the stop follows
const STALL_MS = MANAGE === 'stall-6h' ? 6 * 3_600_000 : null;
const DAY_FLAT = MANAGE === 'day-flat' ? parseFlatTime('16:50') : null;
// --review <moment>=<answer>: one fixed answer at one moment of the trade review (addendum U); null = no review
const REVIEW_ANSWERS = ['close', 'tight', 'half', 'lock'];
const REVIEW = (() => {
    const v = opt('review', 'none');
    if (v === 'none') return null;
    const [moment, answer] = v.split('=');
    if (!POSITION_TRIGGERS.includes(moment) || !REVIEW_ANSWERS.includes(answer)) {
        throw new Error(`--review ${v}: expected <${POSITION_TRIGGERS.join('|')}>=<${REVIEW_ANSWERS.join('|')}>`);
    }
    if (MANAGE !== 'current') throw new Error('--review goes with --manage current only');
    return { moment, answer };
})();
/** the rule proposing the other side counts for this long (live: RULE_SIDE_FRESH_MS) */
const RULE_SIDE_FRESH_MS = 10 * 60_000;
const TARGET_FIRST = new Set((opt('cancel-target-first', '') || '').split(',').filter(Boolean));
const DROP_FAR = Object.fromEntries(
    (opt('drop-far', '') || '')
        .split(',')
        .filter(Boolean)
        .map((kv) => kv.split('='))
        .map(([k, v]) => [k, Number(v)]),
);
for (const [k, v] of Object.entries(DROP_FAR)) {
    if (!(v > 0)) throw new Error(`--drop-far ${k}=${v}: expected a number of stop distances above 0`);
}
const DAY_TREND = Object.fromEntries(
    (opt('day-trend', '') || '')
        .split(',')
        .filter(Boolean)
        .map((kv) => kv.split('='))
        .map(([k, v]) => {
            const n = Number(v);
            if (!Number.isInteger(n) || n < 1) throw new Error(`--day-trend ${k}=${v}: expected SYMBOL=<days>, days a whole number from 1`);
            return [k, n];
        }),
);
const ONLY_SIDE = Object.fromEntries(
    (opt('only-side', '') || '')
        .split(',')
        .filter(Boolean)
        .map((kv) => kv.split('='))
        .map(([k, v]) => {
            if (!/^[A-Z0-9]+\.[a-z0-9-]+$/.test(k) || (v !== 'buy' && v !== 'sell')) {
                throw new Error(`--only-side ${k}=${v}: expected SYMBOL.session=buy|sell`);
            }
            return [k, v === 'buy' ? 1 : -1];
        }),
);
const DUPLICATE_PIPS = 3; // as in gold-automate.service: the same side this close to an open position is the same setup
const N_REASONS = parseInt(opt('reasons', '10'), 10);
const OUT = opt('out');
const ACCOUNTS = opt('accounts');
const QUIET = flag('quiet');
const BASE = opt('base', '5m');
const RR = Object.fromEntries((opt('rr', '') || '').split(',').filter(Boolean).map((kv) => kv.split('=')).map(([k, v]) => [k, Number(v)]));

if (opt('tune')) {
    if (!ta_mod.TA_TUNING) throw new Error('this build has no TA_TUNING — rebuild the API');
    for (const kv of opt('tune').split(',')) {
        const [k, v] = kv.split('=');
        if (!(k in ta_mod.TA_TUNING)) throw new Error(`unknown tuning key ${k}`);
        // a number, true/false, or a word (intradayRangeClock=ny)
        ta_mod.TA_TUNING[k] = v === 'true' ? true : v === 'false' ? false : Number.isNaN(Number(v)) ? v : Number(v);
    }
}
for (const kv of (opt('clone', '') || '').split(',').filter(Boolean)) {
    const [name, spec] = kv.split('=');
    const [like, digits, pip] = spec.split(':');
    const base = INSTRUMENTS[like];
    if (!base) throw new Error(`--clone ${kv}: no profile ${like}`);
    const modes = {};
    for (const [m, spec] of Object.entries(base.modes)) {
        modes[m] = { ...spec, sets: spec.sets.map((x) => (x.symbol === base.key ? { ...x, symbol: name } : x)) };
    }
    INSTRUMENTS[name] = { ...base, key: name, symbolName: name, tradableModes: undefined, session: { ...base.session }, modes };
    if (digits !== undefined) {
        // a market of another price scale: its own decimals and pip, and no round figures (the base's are not its own)
        const d = Number(digits);
        const p = Number(pip);
        if (!Number.isInteger(d) || d < 0 || d > 6 || !(p > 0)) throw new Error(`--clone ${kv}: expected NAME=BASE:decimals:pip`);
        Object.assign(INSTRUMENTS[name], { digits: d, pip: p, round: { ...base.round, buffer: 0, tpBuffer: 0 } });
    }
}
const windows = (s) => s.split(',').map((w) => w.split('-').map(Number));
const SESSIONS = opt('sessions') ? sessions_mod.parseIntradaySessions(opt('sessions')) : null;
if (opt('sessions') && !SESSIONS) {
    throw new Error(`--sessions ${opt('sessions')}: expected names from ${sessions_mod.INTRADAY_SESSION_KEYS.join(', ')}`);
}
const OVERLAP = opt('overlap', sessions_mod.OVERLAP_RULE);
if (!sessions_mod.OVERLAP_RULES.includes(OVERLAP)) throw new Error(`--overlap ${OVERLAP}: expected ${sessions_mod.OVERLAP_RULES.join(', ')}`);
for (const s of SYMBOLS) {
    const p = INSTRUMENTS[s];
    if (opt('scalp-windows')) p.session.scalpWindows = windows(opt('scalp-windows'));
    if (opt('intraday-window')) p.session.intradayWindow = windows(opt('intraday-window'))[0];
    // the gate opens in the hours of every selected session, as the loop's does
    if (SESSIONS) p.session = sessions_mod.withIntradaySessions(p.session, SESSIONS);
}
/** the sessions an intraday round at `t` looks at, the one that trades the minute first; [null] = the rule on TA_TUNING */
function sessionsNow(mode, p, t) {
    if (mode !== 'intraday' || !SESSIONS) return [null];
    const open = sessions_mod.sessionsAt(SESSIONS, p.session, etParts(new Date(t)).min, OVERLAP);
    return open.length ? open : [null];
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
// instruments the table above does not have (addendum V): the costs the 115 research rules used
// (tools/research/lib/costs.js: assumed raw spreads; no commission on index, energy and crypto CFDs)
const { COSTS } = require(path.join(ROOT, 'tools/research/lib/costs'));
const COMMISSION_OF = {};
for (const s of SYMBOLS) {
    if (!(s in SPREAD)) {
        if (!COSTS[s]) throw new Error(`no spread known for ${s}`);
        SPREAD[s] = COSTS[s].spread;
        COMMISSION_OF[s] = COSTS[s].commission;
    }
}
const SPREAD_X = Number(opt('spread-x', '1'));
if (!(SPREAD_X > 0)) throw new Error(`--spread-x ${opt('spread-x')}: expected a number above 0`);
if (SPREAD_X !== 1) for (const s of Object.keys(SPREAD)) SPREAD[s] *= SPREAD_X;
const BUILT_SERIES = flag('built-series');
const M5 = INTERVAL_MS[BASE]; // duration of the bars the replay steps and fills on

const ta = new GoldTaService();
ta.logger = { log() {}, warn() {}, error() {}, debug() {} };

// ---------- data ----------
/** the series a missing one is built from: 15m and 30m from the 5m bars, 4h from the 1h bars */
const BUILT_FROM = { '15m': '5m', '30m': '5m', '4h': '1h' };
const HOUR_MS = 3_600_000;
/**
 * The start of the bar of `tf` that holds a smaller bar opened at `ts`. 15m and 30m bars start on the
 * clock (UTC). The broker's 4h bars start at 17:00 New York (21:00 UTC in summer, 22:00 in winter),
 * the start of its trading day.
 */
function bucketStart(ts, tf) {
    if (tf !== '4h') return Math.floor(ts / INTERVAL_MS[tf]) * INTERVAL_MS[tf];
    const utcMin = Math.floor(ts / 60_000) % 1440;
    // New York's offset from UTC at that time, in hours (-5 or -4)
    const off = Math.round((((etParts(new Date(ts)).min - utcMin + 2160) % 1440) - 720) / 60);
    const local = ts + (off - 17) * HOUR_MS; // 17:00 New York becomes midnight
    return Math.floor(local / (4 * HOUR_MS)) * 4 * HOUR_MS - (off - 17) * HOUR_MS;
}
function build(symbol, tf) {
    const out = [];
    let cur = null;
    for (const b of load(symbol, BUILT_FROM[tf], true)) {
        const start = bucketStart(b.ts, tf);
        if (!cur || cur.ts !== start) {
            cur = { ts: start, open: b.open, high: b.high, low: b.low, close: b.close, volume: b.volume };
            out.push(cur);
        } else {
            if (b.high > cur.high) cur.high = b.high;
            if (b.low < cur.low) cur.low = b.low;
            cur.close = b.close;
            cur.volume += b.volume;
        }
    }
    return out;
}
function load(symbol, tf, fromFile = false) {
    // <SYMBOL>_<TF>.json (fetch_history.py) or <SYMBOL>_<TF>.json.gz (tools/research/fetch_deep.py)
    const file = path.join(HIST, `${symbol}_${TF_FILE[tf]}.json`);
    const has = fs.existsSync(file) || fs.existsSync(`${file}.gz`);
    // no file for it, or the built series was asked for: made from the smaller bars
    if (!fromFile && BUILT_FROM[tf] && (BUILT_SERIES || !has)) return build(symbol, tf);
    const text = fs.existsSync(file) ? fs.readFileSync(file, 'utf8') : zlib.gunzipSync(fs.readFileSync(`${file}.gz`)).toString('utf8');
    const rows = JSON.parse(text);
    return rows.map((r) => ({ ts: r[0], open: r[1], high: r[2], low: r[3], close: r[4], volume: r[5] || 0 }));
}
// --check-built EURUSD: how the built series compare with the broker's own files, then stop
if (opt('check-built')) {
    const sym = opt('check-built');
    for (const tf of Object.keys(BUILT_FROM)) {
        const real = new Map(load(sym, tf, true).map((b) => [b.ts, b]));
        const made = build(sym, tf);
        let same = 0;
        let differ = 0;
        let extra = 0;
        const near = (a, b) => Math.abs(a - b) <= 1e-9 * Math.max(1, Math.abs(a));
        for (const b of made) {
            const r = real.get(b.ts);
            if (!r) extra++;
            else if (near(r.open, b.open) && near(r.high, b.high) && near(r.low, b.low) && near(r.close, b.close)) same++;
            else differ++;
        }
        const madeTs = new Set(made.map((b) => b.ts));
        const missing = [...real.keys()].filter((t) => !madeTs.has(t)).length;
        console.log(
            `${sym} ${tf}: broker ${real.size} bars, built ${made.length}; same prices ${same}, other prices ${differ}, ` +
                `built only ${extra}, broker only ${missing}`,
        );
    }
    process.exit(0);
}
const LOADED = new Map();
/** the account mode replays the same history many times: each file is read once */
function loadOnce(symbol, tf) {
    const key = `${symbol}|${tf}`;
    if (!LOADED.has(key)) LOADED.set(key, load(symbol, tf));
    return LOADED.get(key);
}
function dataFor(symbol, mode, read = load) {
    const p = INSTRUMENTS[symbol];
    const data = {};
    for (const s of p.modes[mode].sets.filter((x) => x.symbol === p.key)) data[s.tf] = read(symbol, s.tf);
    if (!data[BASE]) data[BASE] = read(symbol, BASE);
    return data;
}
/**
 * A side that is not traded in this round: --only-side (research, addendum S), and --day-trend, which
 * is the bot's day-trend rule (GOLD_DAY_TREND, domain/day-trend.ts) read from the daily file of the
 * history. As in the bot it holds for intraday only, and a trend that is not known is not traded.
 */
function sideFiltered(symbol, mode, session, dir, t) {
    const only = session ? ONLY_SIDE[`${symbol}.${session.key}`] : undefined;
    if (only !== undefined && only !== dir) return true;
    const n = DAY_TREND[symbol];
    return n !== undefined && mode === 'intraday' && dayTrendSide(loadOnce(symbol, '1d'), n, t) !== dir;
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
    return SPREAD[symbol] + (COMMISSION_OF[symbol] ?? COMMISSION) * price;
}
/** when a position filled at fillTs is closed for time (live: timeExit() in gold-automate.service); null = never */
function flatTime(mode, fillTs) {
    if (mode === 'intraday' && DAY_FLAT != null) return scalpFlatAt(fillTs, DAY_FLAT);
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
    if (slHit) {
        const how = o.rvStop != null && o.stop === o.rvStop ? 'rstop' : o.be ? (o.stop === o.beStop ? 'be' : 'trail') : 'sl';
        return close(o, o.stop, how, bar.ts, symbol);
    }
    const tpHit = buy ? bar.high >= o.tp : bar.low + sp <= o.tp;
    if (tpHit) return close(o, o.tp, 'tp', bar.ts, symbol);
    // time exit: flat at the close of the bar that ends at it (sells buy back at the ask)
    if (o.flatAt != null && bar.ts + M5 >= o.flatAt) return close(o, buy ? bar.close : bar.close + sp, 'time', bar.ts, symbol);
    // --manage stall-6h: still on its first stop six hours after the fill
    if (STALL_MS != null && !o.be && bar.ts + M5 >= o.fillTs + STALL_MS) {
        return close(o, buy ? bar.close : bar.close + sp, 'time', bar.ts, symbol);
    }
    const best = buy ? bar.high : bar.low + sp;
    const worst = buy ? bar.low : bar.high + sp;
    const progress = (o.dir * (best - o.entry)) / o.risk;
    // the best and the worst open result of the trade, in R (bars after the fill bar)
    o.mfe = Math.max(o.mfe ?? 0, progress);
    o.mae = Math.min(o.mae ?? 0, (o.dir * (worst - o.entry)) / o.risk);
    if (RATCHET_FROM != null) {
        // --manage ratchet50*: the stop sits at half the best open profit and never moves back
        if (progress >= RATCHET_FROM) {
            const half = o.entry + 0.5 * (best - o.entry);
            if (!o.be || o.dir * (half - o.stop) > 0) o.stop = half;
            o.be = true;
        }
        return null;
    }
    // management, as manageOpenPositions(): +1R → stop to entry +0.1R · from +1.5R trail 0.75R behind
    if (progress >= 1 && !o.be) {
        o.be = true;
        o.beStop = o.entry + o.dir * 0.1 * o.risk;
        // a stop a trade review moved past the lock already stays where it is (live: lockAndTrail())
        if (o.dir * (o.beStop - o.stop) > 0) o.stop = o.beStop;
    }
    if (progress >= 1.5 && o.be) {
        const trail = best - o.dir * 0.75 * o.risk;
        if (o.dir * (trail - o.stop) >= 0.25 * o.risk) o.stop = trail;
    }
    // --manage near-target: from 80% of the way to the target the stop trails 0.25R behind the best price
    if (MANAGE === 'near-target' && o.dir * (best - o.entry) >= 0.8 * o.dir * (o.tp - o.entry)) {
        const tight = best - o.dir * 0.25 * o.risk;
        if (o.dir * (tight - o.stop) > 0) {
            o.stop = tight;
            o.be = true;
        }
    }
    return null;
}
/**
 * --review: the look of the trade review at one open position, at the close of a bar (live:
 * reviewPosition(), every minute). The moment is found by the live positionTrigger(); every moment
 * that fires is used up, as live, and only the one named by --review gets the fixed answer.
 * Returns a closed trade when the answer closes the position, otherwise null.
 */
function reviewAt(o, bar, symbol) {
    const T = bar.ts + M5;
    const px = bar.close; // the newest bid, as the loop's last minute close
    const openR = (o.dir * (px - o.entry)) / o.risk;
    // the best open result on closes, as the loop counts it
    o.bestC = Math.max(o.bestC ?? openR, openR);
    if (inRollover(new Date(T))) return null;
    const done = (o.rvDone ??= new Set());
    if (done.size >= REVIEW_LIMITS.maxPerTrade) return null;
    const view = {
        mode: o.mode,
        dir: o.dir,
        entry: o.entry,
        firstStop: o.sl,
        stop: o.stop,
        target: o.tp,
        openedAt: o.fillTs,
        price: px,
        bestR: o.bestC,
    };
    let fired = positionTrigger(view, T, done);
    if (!fired && o.opp != null && T - o.opp < RULE_SIDE_FRESH_MS && !done.has('opposite_signal')) {
        fired = { trigger: 'opposite_signal', key: 'opposite_signal' };
    }
    if (!fired) return null;
    done.add(fired.key);
    const note = { m: fired.trigger, ts: T, r: openR, best: o.bestC };
    (o.rv ??= []).push(note);
    if (fired.trigger !== REVIEW.moment) return null;
    const buy = o.dir > 0;
    if (REVIEW.answer === 'close') {
        note.a = 'close';
        return close(o, buy ? px : px + SPREAD[symbol], 'review', bar.ts, symbol);
    }
    let s;
    if (REVIEW.answer === 'tight') s = px - o.dir * REVIEW_LIMITS.minStopGapR * o.risk;
    else if (REVIEW.answer === 'half') {
        if (openR <= 0) return null;
        s = o.entry + 0.5 * (px - o.entry);
    } else s = o.entry + o.dir * 0.1 * o.risk;
    // checkPositionAnswer(): it must protect more than the stop held and stay 0.25R from the price
    if (!(o.dir * (s - o.stop) > 0)) return null;
    if ((o.dir * (px - s)) / o.risk < REVIEW_LIMITS.minStopGapR - 1e-9) return null;
    o.stop = s;
    o.rvStop = s;
    note.a = REVIEW.answer;
    note.stop = s;
    return null;
}
/** a close the loop's cooldown counts: the first stop, or a close by a review at a loss */
const lostClose = (d) => d.outcome === 'sl' || ((d.outcome === 'review' || d.outcome === 'rstop') && d.r < 0);
function close(o, px, outcome, ts, symbol) {
    const r = (o.dir * (px - o.entry) - costOf(symbol, o.entry)) / o.risk;
    return { ...o, outcome, r, exitTs: ts, exitPx: px };
}

// The account mode replays the same rounds in every account and window. What the rule answers at a
// round, and whether the session gate is open, depend on the instrument, the mode and the time only.
const DECISIONS = ACCOUNTS ? new Map() : null;
const GATES = ACCOUNTS ? new Map() : null;
function decide(symbol, mode, p, spec, sets, data, t, session = null) {
    const key = DECISIONS ? `${symbol}|${mode}|${t}|${session?.key ?? ''}` : null;
    if (key && DECISIONS.has(key)) return DECISIONS.get(key);
    const series = {};
    for (const s of sets) series[seriesKey(p, s.tf)] = enrich(seriesAt(data, s.tf, s.nBars, t));
    const realNow = Date.now;
    Date.now = () => t;
    let d;
    try {
        d = ta.analyze(mode, series, {
            rrMin: RR[mode] ?? spec.rrMin,
            sizeCap: null,
            profile: p,
            ...(session ? { range: session.range, rangeName: session.rangeName } : {}),
        });
    } finally {
        Date.now = realNow;
    }
    if (key) {
        // only what the replay reads: nine years of rounds are kept
        d =
            d.order_type === 'NO_TRADE'
                ? { order_type: d.order_type, reason: d.reason }
                : {
                      order_type: d.order_type,
                      entry: d.entry,
                      sl: d.sl,
                      tp1: d.tp1,
                      rr_tp1: d.rr_tp1,
                      confidence: d.confidence,
                      size: d.size,
                      playbook_ref: d.playbook_ref,
                      valid_until_utc: d.valid_until_utc,
                      reason: d.reason,
                  };
        DECISIONS.set(key, d);
    }
    return d;
}
function gated(symbol, mode, p, t) {
    const key = GATES ? `${symbol}|${mode}|${t}` : null;
    if (key && GATES.has(key)) return GATES.get(key);
    const et = etParts(new Date(t));
    const closed = !!sessionBlock(mode, p.session, et.min, et.dow);
    if (key) GATES.set(key, closed);
    return closed;
}

/**
 * What "the first break per side" is counted in. The Asian range: the UTC day, as in the loop.
 * Intraday on another range (--tune intradayRange..., addendum P): that range, which need not lie
 * inside one UTC day.
 */
function breakPeriod(mode, t, session = null) {
    if (session) return sessions_mod.breakPeriod(session, t);
    const tt = ta_mod.TA_TUNING;
    const asian = tt.intradayRangeClock === 'utc' && tt.intradayRangeEndMin === 420 && tt.intradayRangeHours === 8;
    if (mode === 'intraday' && !asian) {
        const w = ta_mod.rangeWindow(t, {
            clock: tt.intradayRangeClock,
            endMin: tt.intradayRangeEndMin,
            hours: tt.intradayRangeHours,
        });
        if (w) return `range ${w.end}`;
    }
    return new Date(t).toISOString().slice(0, 10);
}

// ---------- one instrument × one mode ----------
/**
 * A generator, so that several instruments and modes can be replayed together under one account
 * (ctx.account): it yields a sort key before every step that reads or changes what the account
 * shares, first the fills and exits of a bar and then its round, and whoever drives it resumes the
 * generator with the smallest key. Driven alone to its end it is the replay of one instrument and mode.
 */
function* run(symbol, mode, data, ctx = {}) {
    const from = ctx.from ?? FROM;
    const to = ctx.to ?? TO;
    const acct = ctx.account ?? null;
    const p = INSTRUMENTS[symbol];
    const spec = p.modes[mode];
    const sets = spec.sets.filter((s) => s.symbol === p.key);
    const m5 = data[BASE];
    const period = PERIOD_MIN[mode] * 60_000;
    const stats = { rounds: 0, gated: 0, reasons: new Map(), signals: 0, lowConf: 0, busy: 0, cooldown: 0, laterBreak: 0, filtered: 0, chased: 0, duplicate: 0, cancelled: 0, waited: 0, far: 0, targetFirst: 0, slots: 0, floor: 0, dailyStop: 0, budget: 0 };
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
    // what the loop counts as exposure on an instrument: open positions and waiting orders
    acct?.runners.push({ symbol, count: () => positions.length + (order ? 1 : 0) });

    const start = Math.max(from, m5[0].ts + 30 * 86_400_000);
    for (let k = lastAtOrBefore(m5, start); k < m5.length; k++) {
        if (k < 0) continue;
        const bar = m5[k];
        const T = bar.ts + M5; // this bar has just closed
        const past = T > to;
        if (past) {
            // under an account what is open runs to its exit, so that a window's result holds every trade it took
            if (!acct || positions.length === 0) break;
            order = null;
        }
        if (acct && (positions.length || order)) yield T * 2;

        for (let i = 0; i < positions.length; i++) {
            // the stops first, then the look of the review at the close of the bar (--review)
            const done = step(positions[i], bar, symbol) ?? (REVIEW ? reviewAt(positions[i], bar, symbol) : null);
            if (done) {
                trades.push(done);
                acct?.closed(done);
                if (lostClose(done)) lossUntil = T + COOLDOWN_BARS * period;
                positions.splice(i--, 1);
            }
        }
        if (order) {
            const done = step(order, bar, symbol);
            if (done) {
                trades.push(done);
                acct?.closed(done);
                if (lostClose(done)) lossUntil = T + COOLDOWN_BARS * period;
                order = null;
            } else if (order.state === 'open') {
                positions.push(order);
                order = null;
            } else if (order.kind === 'LIMIT') {
                // still waiting: has the market reached the order's target without it?
                const reached = order.dir > 0 ? bar.high >= order.tp : bar.low + SPREAD[symbol] <= order.tp;
                if (reached) {
                    order.tpSeen = true;
                    if (setup) setup.tpSeen = true;
                    if (TARGET_FIRST.has(mode)) {
                        trades.push({ ...order, outcome: 'target-first', r: 0, exitTs: T });
                        order = null;
                        stats.targetFirst++;
                    }
                }
            }
        }

        const due =
            mode === 'position'
                ? T % 86_400_000 === (BASE === '5m' ? 22 * 3_600_000 + 10 * 60_000 : 23 * 3_600_000)
                : T % period === 0;
        if (!due || past) continue;
        const t = T + OFFSET_MS[mode];
        if (gated(symbol, mode, p, t)) {
            stats.gated++;
            continue;
        }
        stats.rounds++;
        if (acct) {
            yield T * 2 + 1;
            // the loop's guards before the rule runs
            if (acct.perInstrument && acct.exposure(symbol) >= acct.perInstrument) {
                stats.busy++;
                continue;
            }
            if (acct.slots && acct.total() >= acct.slots) {
                stats.slots++;
                continue;
            }
            const block = acct.blocked(t);
            if (block) {
                stats[block]++;
                continue;
            }
        }
        if (positions.length >= MAX_OPEN) {
            stats.busy++;
            continue;
        }
        if (t < lossUntil) {
            stats.cooldown++;
            continue;
        }

        // every session open at this minute, in the order they trade it: the first with a break that is still unused
        let d;
        let session = null;
        for (const s of sessionsNow(mode, p, t)) {
            session = s;
            d = decide(symbol, mode, p, spec, sets, data, t, s);
            if (d.order_type === 'NO_TRADE') continue;
            const side = d.order_type.startsWith('BUY') ? 1 : -1;
            if (!isRangeBreak(d.playbook_ref) || !breakDay.has(`${side}:${breakPeriod(mode, t, s)}`)) break;
        }
        if (d.order_type === 'NO_TRADE') {
            count(stats.reasons, d.reason.replace(/-?\d+(\.\d+)?/g, 'N').slice(0, 110));
            dropStale(t);
            setup = null;
            continue;
        }
        stats.signals++;
        if (REVIEW) {
            // the rule proposes this side: the review of a position on the other side sees it. As
            // live (noteRuleSide()): before the confidence gate, and not for a side the day trend
            // does not trade or a setup that has waited its time, which are no proposals by then
            const side = d.order_type.startsWith('BUY') ? 1 : -1;
            const waited =
                MAX_WAIT[mode] &&
                setup &&
                setup.dir === side &&
                Math.abs(setup.entry - d.entry) <= DUPLICATE_PIPS * p.pip &&
                t - setup.since >= MAX_WAIT[mode];
            if (!waited && !sideFiltered(symbol, mode, session, side, t)) {
                for (const x of positions) if (x.dir === -side) x.opp = t;
            }
        }
        if (d.confidence < MIN_CONF) {
            stats.lowConf++;
            dropStale(t);
            setup = null;
            continue;
        }
        const dir = d.order_type.startsWith('BUY') ? 1 : -1;
        // --day-trend / --only-side: a side that is not traded is a round without a proposal
        if (sideFiltered(symbol, mode, session, dir, t)) {
            stats.filtered++;
            dropStale(t);
            setup = null;
            continue;
        }
        if (order && order.dir !== dir) dropStale(t); // the rule now proposes the other side
        // the same side at the same level as the round before = the same setup, growing older
        if (!setup || setup.dir !== dir || Math.abs(setup.entry - d.entry) > DUPLICATE_PIPS * p.pip) {
            setup = { dir, entry: d.entry, since: t };
        }
        // --cancel-target-first: the market has been to this setup's target without it; it is not sent again
        if (TARGET_FIRST.has(mode) && setup.tpSeen) {
            if (order) {
                trades.push({ ...order, outcome: 'target-first', r: 0, exitTs: t });
                order = null;
            }
            continue;
        }
        // --drop-far: the market is further from this setup's limit entry than the given number of stop distances
        if (DROP_FAR[mode] && d.order_type.endsWith('LIMIT')) {
            const away = dir > 0 ? bar.close + SPREAD[symbol] - d.entry : d.entry - bar.close;
            if (away > DROP_FAR[mode] * Math.abs(d.entry - d.sl)) setup.far = true;
            if (setup.far) {
                if (order) {
                    trades.push({ ...order, outcome: 'far', r: 0, exitTs: t });
                    order = null;
                }
                stats.far++;
                continue;
            }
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
            const key = `${dir}:${breakPeriod(mode, t, session)}`;
            if (breakDay.has(key)) {
                stats.laterBreak++;
                continue;
            }
            breakDay.set(key, t);
            // two sessions on one minute share the move: the side is used in both of their ranges
            if (session && OVERLAP === 'both') {
                for (const o of sessionsNow(mode, p, t)) breakDay.set(`${dir}:${breakPeriod(mode, t, o)}`, t);
            }
        }
        // the risk budget: after the rule, so the day's break is used up as in the loop
        const sized = acct?.budget ? acct.size(d, p) : null;
        if (acct?.budget && !sized) {
            stats.budget++;
            continue;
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
            ...(sized ? { lots: sized.lots, riskUsd: risk * sized.perUnit * sized.lots } : {}),
            signalTs: t,
            setupTs: setup.since, // first round of the run that proposed this setup
            ...(setup.tpSeen ? { tpSeen: true } : {}), // the market reached the target while this setup waited
            expires: Math.min(
                d.valid_until_utc ? Date.parse(d.valid_until_utc) : t + 2 * 3_600_000,
                waitCap ? setup.since + waitCap : Infinity,
            ),
            reason: d.reason,
            ...(session ? { session: session.key } : {}),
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
    return { stats, trades };
}
function replay(symbol, mode, data, sink) {
    const g = run(symbol, mode, data);
    let n = g.next();
    while (!n.done) n = g.next();
    for (const tr of n.value.trades) sink(tr);
    return n.value;
}

// ---------- the account around the rules (--accounts) ----------
const DAY = 86_400_000;
const SIZE_FACTOR = { full: 1, half: 0.5, quarter: 0.25 };
const RISK_TOLERANCE = 1.2; // GOLD_RISK_TOLERANCE
function account(spec, withBalance) {
    const budget = spec.budget || 0;
    const a = {
        slots: spec.slots || 0,
        perInstrument: spec.per_instrument || 0,
        budget,
        runners: [],
        balance: withBalance ? spec.start : null,
        floor: withBalance ? 0.2 * spec.start : null,
        fellBelowFloor: false,
        dayPnl: new Map(),
        exposure: (symbol) => a.runners.reduce((n, r) => n + (r.symbol === symbol ? r.count() : 0), 0),
        total: () => a.runners.reduce((n, r) => n + r.count(), 0),
        /** floor and daily stop, as accountFloorBlock() and the daily-stop guard of the loop */
        blocked(t) {
            if (a.balance != null && a.balance < a.floor) return 'floor';
            if (budget && (a.dayPnl.get(Math.floor(t / DAY)) ?? 0) <= -3 * budget) return 'dailyStop';
            return null;
        },
        /** the lot as sizeOrder(), refused as checkRiskBudget(): null = over the budget */
        size(d, p) {
            const perUnit = usdPerUnitMovePerLot(p, d.entry);
            const usdPerLot = Math.abs(d.entry - d.sl) * perUnit;
            const raw = (budget * (SIZE_FACTOR[d.size] ?? 1)) / usdPerLot;
            const lots = Math.min(
                p.maxLot,
                spec.lot === 'round-up' ? Math.max(0.01, Math.round(raw * 100) / 100) : orderLots(raw, usdPerLot, budget * RISK_TOLERANCE),
            );
            return usdPerLot * lots > budget * RISK_TOLERANCE ? null : { lots, perUnit };
        },
        closed(tr) {
            if (tr.fillTs == null || !tr.riskUsd) return;
            const pnl = tr.r * tr.riskUsd;
            const day = Math.floor(tr.exitTs / DAY);
            a.dayPnl.set(day, (a.dayPnl.get(day) ?? 0) + pnl);
            if (a.balance != null) {
                a.balance += pnl;
                if (a.balance < a.floor) a.fellBelowFloor = true;
            }
        },
    };
    return a;
}
/** the instruments and modes of one account replayed together, from `from` to `to` */
function together(spec, from, to, withBalance) {
    const acct = account(spec, withBalance);
    const registry = Object.keys(INSTRUMENTS);
    const pairs = [];
    for (const mode of spec.modes) {
        for (const symbol of spec.symbols) {
            const p = INSTRUMENTS[symbol];
            if (!p.tradableModes || p.tradableModes.includes(mode)) pairs.push({ symbol, mode });
        }
    }
    // rounds of the same bar: in the order of the loop's offsets, then the loop's order of instruments
    pairs.sort((x, y) => OFFSET_MS[x.mode] - OFFSET_MS[y.mode] || registry.indexOf(x.symbol) - registry.indexOf(y.symbol));
    const gens = pairs.map((x) => run(x.symbol, x.mode, dataFor(x.symbol, x.mode, loadOnce), { from, to, account: acct }));
    const next = gens.map((g) => g.next());
    for (;;) {
        let best = -1;
        for (let i = 0; i < next.length; i++) {
            if (!next[i].done && (best < 0 || next[i].value < next[best].value)) best = i;
        }
        if (best < 0) break;
        next[best] = gens[best].next();
    }
    const trades = [];
    const stats = {};
    for (const n of next) {
        for (const tr of n.value.trades) trades.push(tr);
        for (const [k, v] of Object.entries(n.value.stats)) if (typeof v === 'number') stats[k] = (stats[k] ?? 0) + v;
    }
    return { acct, trades, stats };
}

// ---------- report ----------
const FILLED = new Set(['tp', 'sl', 'be', 'trail', 'time', 'review', 'rstop']);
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

/** how often an account fills: per week, the share of weekdays without a fill, the longest gap in days */
function frequency(trades) {
    const f = trades.filter((t) => FILLED.has(t.outcome)).sort((x, y) => x.fillTs - y.fillTs);
    const by = (k) => f.reduce((m, t) => ({ ...m, [t[k]]: (m[t[k]] ?? 0) + 1 }), {});
    if (f.length < 2) return { fills: f.length, per_week: 0, no_fill: 1, gap: 0, by_mode: by('mode'), by_symbol: by('symbol') };
    const a = f[0].fillTs;
    const b = f[f.length - 1].fillTs;
    const days = new Set(f.map((t) => Math.floor(t.fillTs / DAY)));
    let weekdays = 0;
    let without = 0;
    for (let d = Math.floor(a / DAY); d <= Math.floor(b / DAY); d++) {
        const dow = new Date(d * DAY).getUTCDay();
        if (dow === 0 || dow === 6) continue;
        weekdays++;
        if (!days.has(d)) without++;
    }
    const sorted = [...days].sort((x, y) => x - y);
    let gap = 0;
    for (let i = 1; i < sorted.length; i++) gap = Math.max(gap, sorted[i] - sorted[i - 1]);
    return { fills: f.length, per_week: f.length / ((b - a) / (7 * DAY)), no_fill: without / weekdays, gap, by_mode: by('mode'), by_symbol: by('symbol') };
}
function runAccounts() {
    const specs = JSON.parse(fs.readFileSync(ACCOUNTS, 'utf8'));
    const windows = [];
    for (let y = 2018, m = 3; y < 2025 || (y === 2025 && m <= 12); m === 12 ? (y++, (m = 1)) : m++) {
        windows.push([Date.UTC(y, m - 1, 1), Date.UTC(y + 1, m - 1, 1)]);
    }
    const pct = (v) => `${(100 * v).toFixed(0)}%`;
    const signed = (v) => `${v >= 0 ? '+' : ''}${(100 * v).toFixed(0)}%`;
    const summary = [];
    const tradesDir = opt('accounts-trades');
    if (tradesDir) fs.mkdirSync(tradesDir, { recursive: true });
    for (const spec of specs) {
        const t0 = Date.now();
        const whole = together(spec, FROM, TO, false);
        const freq = frequency(whole.trades);
        if (tradesDir) {
            const slug = spec.name.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');
            fs.writeFileSync(path.join(tradesDir, `${slug}.jsonl`), whole.trades.map((t) => JSON.stringify(t)).join('\n') + '\n');
        }
        const row = { name: spec.name, spec, whole: { ...freq, stats: whole.stats } };
        let line =
            `${spec.name.padEnd(44)} ${freq.per_week.toFixed(1).padStart(5)}/wk  no fill on ${pct(freq.no_fill).padStart(4)} of weekdays  gap ${String(freq.gap).padStart(3)} d` +
            `  [slots full ${whole.stats.slots}, instrument busy ${whole.stats.busy}, over budget ${whole.stats.budget}, daily stop ${whole.stats.dailyStop}]`;
        if (spec.windows !== false && spec.start) {
            const rs = windows.map(([a, b]) => {
                const w = together(spec, a, b - 1, true);
                return { ret: w.acct.balance / spec.start - 1, out: w.acct.fellBelowFloor, fills: w.trades.filter((t) => FILLED.has(t.outcome)).length };
            });
            const ret = rs.map((r) => r.ret).sort((x, y) => x - y);
            const q = (v) => ret[Math.min(ret.length - 1, Math.max(0, Math.round(v * (ret.length - 1))))];
            const median = ret.length % 2 ? ret[(ret.length - 1) / 2] : (ret[ret.length / 2 - 1] + ret[ret.length / 2]) / 2;
            row.windows = {
                n: rs.length,
                per_week: rs.reduce((s2, r) => s2 + r.fills, 0) / rs.length / 52.18,
                doubled: rs.filter((r) => r.ret >= 1).length / rs.length,
                below_start: rs.filter((r) => r.ret < 0).length / rs.length,
                fell_below_floor: rs.filter((r) => r.out).length / rs.length,
                median,
                p10: q(0.1),
                p90: q(0.9),
            };
            const w = row.windows;
            line +=
                `\n${''.padEnd(44)} ${w.n} windows: doubled ${pct(w.doubled).padStart(4)}  below the start ${pct(w.below_start).padStart(4)}  fell below the floor ${pct(w.fell_below_floor).padStart(4)}` +
                `  median ${signed(w.median).padStart(5)}  middle 80% ${signed(w.p10)} to ${signed(w.p90)}  (${w.per_week.toFixed(1)} fills/wk over the year)`;
        }
        console.log(`${line}   ${((Date.now() - t0) / 1000).toFixed(0)} s`);
        summary.push(row);
    }
    if (opt('accounts-out')) fs.writeFileSync(opt('accounts-out'), JSON.stringify(summary, null, 1));
}
if (ACCOUNTS) {
    runAccounts();
    process.exit(0);
}

const out = OUT ? fs.createWriteStream(OUT) : null;
const all = [];
for (const mode of MODES) {
    const perMode = [];
    const reasons = new Map();
    const agg = { rounds: 0, gated: 0, signals: 0, lowConf: 0, busy: 0, cooldown: 0, laterBreak: 0, filtered: 0, chased: 0, duplicate: 0, cancelled: 0, waited: 0, far: 0 };
    let weeks = 0;
    for (const symbol of SYMBOLS) {
        const p = INSTRUMENTS[symbol];
        if (!flag('all-modes') && p.tradableModes && !p.tradableModes.includes(mode)) continue;
        const data = dataFor(symbol, mode);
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
                (agg.filtered ? ` · left out by --day-trend / --only-side ${agg.filtered}` : '') +
                ` · later break same side ${agg.laterBreak} · not chased ${agg.chased} · position open ${agg.busy} · cooldown ${agg.cooldown} · duplicate ${agg.duplicate} · cancelled stale ${agg.cancelled} · waited too long ${agg.waited}` +
                (agg.far ? ` · too far from the price ${agg.far}` : ''),
        );
        const noTrade = [...reasons.values()].reduce((a, b) => a + b, 0);
        for (const [r, n] of [...reasons].sort((a, b) => b[1] - a[1]).slice(0, N_REASONS)) {
            console.log(`   ${String(n).padStart(6)} ${((100 * n) / noTrade).toFixed(0).padStart(3)}%  ${r}`);
        }
    }
}
out?.end();
