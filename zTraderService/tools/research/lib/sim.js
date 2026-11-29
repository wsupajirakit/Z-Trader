'use strict';
// One order, from the signal to the exit, on the broker's bid bars with the costs a retail CFD
// account pays. Where the order of events inside a bar is unknown, the worse case for the
// trader is taken. The bar loop allocates nothing: hundreds of variants x 31 instruments.

const { barCalendar, barCount } = require('./data');

const BAR_MS = 5 * 60000;
const MAX_GAP_MS = 30 * 60000;

// simulateInto() status codes
const S_TRADE = 1;        // filled and closed
const S_EXPIRED = 2;      // pending order cancelled unfilled (expireBars or exitAtTs)
const S_GAP = 3;          // MKT skipped: bar i + 1 opens > 30 min after bar i closed
const S_END_PENDING = 4;  // data ended while the order was still pending
const S_END_OPEN = 5;     // data ended while the trade was open

const STOP_OUTCOME = ['sl', 'be', 'trail'];

// Nights paid for the 17:00 New York rollover of each weekday (0 = Sunday), fx and metal: the
// Wednesday rollover moves the spot value date over the weekend and pays three, so Saturday and
// Sunday pay none. Other classes pay one per calendar day (the weekend shows up as Fri+Sat+Sun).
const FX_NIGHTS = [0, 1, 1, 3, 1, 1, 0];

/**
 * Nights financed between two FX day ids: every 17:00 New York instant T with
 * fillBarOpen < T <= exitBarOpen lies on a New York date in [fromDay, toDay - 1].
 */
function nightsBetween(fromDay, toDay, tripleWednesday) {
    if (!(toDay > fromDay)) return 0;
    const span = toDay - fromDay;
    if (!tripleWednesday) return span;
    const weeks = Math.floor(span / 7);
    let nights = weeks * 7;
    for (let d = fromDay + weeks * 7; d < toDay; d++) nights += FX_NIGHTS[((d + 4) % 7 + 7) % 7];
    return nights;
}

function num(x, dflt) {
    return x === undefined || x === null ? dflt : x;
}

function finish(out, status, endI) {
    out.status = status;
    out.endI = endI;
    return status;
}

/**
 * Simulates one signal into `out` (reused by the caller, so nothing is allocated) and returns a
 * status code. On S_TRADE out holds the trade fields of simulate(). out.endI is the bar index at
 * which the order or trade stopped occupying the slot: a later signal with i < endI is "busy".
 */
function simulateInto(out, bars, sig, ex, cost) {
    const n = barCount(bars);
    const ts = bars.ts, O = bars.o, H = bars.h, L = bars.l, C = bars.c;
    const i = sig.i, dir = sig.dir, risk = sig.risk;
    const kind = sig.kind === 'MKT' ? 0 : sig.kind === 'STOP' ? 1 : sig.kind === 'LIMIT' ? 2 : -1;
    if (kind < 0) throw new TypeError(`simulate: unknown order kind ${sig.kind}`);
    if (dir !== 1 && dir !== -1) throw new TypeError(`simulate: dir must be +1 or -1, got ${dir}`);
    if (!(risk > 0) || risk === Infinity) throw new TypeError(`simulate: risk must be > 0, got ${risk}`);
    if (!Number.isInteger(i) || i < 0) throw new TypeError(`simulate: i must be a bar index, got ${i}`);
    const e = ex || {};
    const slMult = num(e.sl, 1);
    if (!(slMult > 0)) throw new TypeError('simulate: exit.sl must be > 0');
    const tpMult = num(e.tp, NaN);
    const timeBars = e.timeBars === undefined || e.timeBars === null ? Infinity : Math.max(1, e.timeBars);
    const exitAt = num(sig.exitAtTs, Infinity);
    const c = cost || {};
    const spread = num(c.spread, 0);
    const spreadRoll = spread * num(c.rolloverMult, 1);
    const slip = num(c.stopSlip, 0.5);
    const barMs = bars.barMs > 0 ? bars.barMs : BAR_MS;
    const cal = barCalendar(bars);
    const roll = cal.roll;

    out.i = i; out.dir = dir; out.risk = risk; out.kind = sig.kind;
    out.fillI = -1; out.exitI = -1; out.entry = NaN; out.exit = NaN; out.ref = NaN;
    out.r = 0; out.gross = 0; out.cost = 0; out.outcome = ''; out.bars = 0;
    out.mfeR = NaN; out.maeR = NaN; out.nights = 0;

    if (i + 1 >= n) return finish(out, S_END_PENDING, Infinity);

    // ---- fill
    let f, entry, ref;
    if (kind === 0) {
        f = i + 1;
        if (ts[f] - (ts[i] + barMs) > MAX_GAP_MS) return finish(out, S_GAP, -1);
        if (ts[f] >= exitAt) { out.outcome = 'expired'; return finish(out, S_EXPIRED, f); }
        const sp = roll[f] ? spreadRoll : spread;
        entry = dir > 0 ? O[f] + sp : O[f];
        ref = entry;
    } else {
        const px = sig.px;
        if (!Number.isFinite(px)) throw new TypeError('simulate: STOP and LIMIT orders need a finite px');
        const expire = sig.expireBars === undefined || sig.expireBars === null ? Infinity : Math.floor(sig.expireBars);
        const lastFill = i + expire;            // the last bar allowed to fill
        const until = lastFill < n - 1 ? lastFill : n - 1;
        let j = i + 1;
        entry = NaN;
        for (; j <= until; j++) {
            if (ts[j] >= exitAt) { out.outcome = 'expired'; return finish(out, S_EXPIRED, j); }
            const sp = roll[j] ? spreadRoll : spread;
            if (kind === 1) {
                if (dir > 0) {
                    if (H[j] + sp >= px) { const a = O[j] + sp; entry = (a > px ? a : px) + slip * sp; break; }
                } else if (L[j] <= px) { entry = (O[j] < px ? O[j] : px) - slip * sp; break; }
            } else if (dir > 0) {
                if (L[j] + sp <= px) { const a = O[j] + sp; entry = a < px ? a : px; break; }
            } else if (H[j] >= px) { entry = O[j] > px ? O[j] : px; break; }
        }
        if (j > until) {
            if (lastFill <= n - 1) { out.outcome = 'expired'; return finish(out, S_EXPIRED, lastFill); }
            return finish(out, S_END_PENDING, Infinity);
        }
        f = j;
        ref = px;
    }

    // ---- manage and exit
    const slDist = slMult * risk;
    let stop = ref - dir * slDist;
    const hasTp = tpMult === tpMult;
    const tpPx = hasTp ? ref + dir * tpMult * risk : 0;
    const be = e.be, tr = e.trail;
    const beAt = be ? num(be.at, Infinity) * risk : Infinity;
    const beStop = be ? ref + dir * num(be.lock, 0) * risk : 0;
    const trFrom = tr ? num(tr.from, Infinity) * risk : Infinity;
    const trDist = tr ? num(tr.dist, 0) * risk : 0;
    const trStep = tr ? num(tr.step, 0) * risk : 0;
    const timeIdx = f + timeBars;
    let stopKind = 0;
    let bestEx = -Infinity, worstEx = Infinity;
    let x = -1, exitPx = NaN, outcome = '';

    for (let j = f; j < n; j++) {
        const sp = roll[j] ? spreadRoll : spread;
        const o = O[j];
        // time exits close at the open, before anything else in that bar can happen
        if (j > f && (j >= timeIdx || ts[j] >= exitAt)) {
            exitPx = dir > 0 ? o : o + sp;
            const ev = dir * (exitPx - ref);
            if (ev > bestEx) bestEx = ev;
            if (ev < worstEx) worstEx = ev;
            x = j;
            outcome = 'time';
            break;
        }
        const hi = H[j], lo = L[j];
        // excursions on the side the position closes on (bid for longs, ask for shorts); in the
        // fill bar of a LIMIT the favourable extreme may predate the fill, so only the close counts
        let fav, adv;
        if (dir > 0) { fav = hi; adv = lo; } else { fav = lo + sp; adv = hi + sp; }
        if (j === f && kind === 2) fav = dir > 0 ? C[j] : C[j] + sp;
        const fe = dir * (fav - ref), ae = dir * (adv - ref);
        if (fe > bestEx) bestEx = fe;
        if (ae < worstEx) worstEx = ae;
        // 1. stop-loss first: with stop and target in one bar the stop is assumed to come first
        if (dir > 0 ? lo <= stop : hi + sp >= stop) {
            exitPx = dir > 0 ? (o < stop ? o : stop) - slip * sp : (o + sp > stop ? o + sp : stop) + slip * sp;
            x = j;
            outcome = STOP_OUTCOME[stopKind];
            break;
        }
        // 2. target: not in the fill bar of a STOP or LIMIT (it cannot be shown to follow the fill)
        if (hasTp && (j > f || kind === 0) && (dir > 0 ? hi >= tpPx : lo + sp <= tpPx)) {
            exitPx = tpPx;
            x = j;
            outcome = 'tp';
            break;
        }
        // 3. break-even and trailing react to this closed bar, effective from the next one
        if (bestEx >= beAt && dir * (beStop - stop) > 0) { stop = beStop; stopKind = 1; }
        if (bestEx >= trFrom) {
            const cand = ref + dir * (bestEx - trDist);
            const gain = dir * (cand - stop);
            if (gain > 0 && gain >= trStep) { stop = cand; stopKind = 2; }
        }
    }

    out.fillI = f; out.entry = entry; out.ref = ref;
    if (x < 0) return finish(out, S_END_OPEN, Infinity);

    const triple = c.cls === 'fx' || c.cls === 'metal';
    const nights = nightsBetween(cal.fx[f], cal.fx[x], triple);
    const fin = c.financing ? num(dir > 0 ? c.financing.long : c.financing.short, 0) : 0;
    const costV = num(c.commission, 0) * entry + (fin / 365) * entry * nights;
    const gross = dir * (exitPx - entry);
    out.exitI = x;
    out.exit = exitPx;
    out.gross = gross;
    out.cost = costV;
    out.r = (gross - costV) / slDist;
    out.outcome = outcome;
    out.bars = x - f;
    out.mfeR = bestEx / risk;
    out.maeR = worstEx / risk;
    out.nights = nights;
    return finish(out, S_TRADE, x);
}

const scratch = {};

/**
 * simulate(bars, signal, exit, cost) -> trade | { outcome: 'expired', r: 0 } | null.
 * null = MKT skipped after a gap, or the data ended while the order was pending or the trade open.
 */
function simulate(bars, signal, exit, cost) {
    const st = simulateInto(scratch, bars, signal, exit, cost);
    if (st === S_TRADE) {
        const s = scratch;
        return {
            i: s.i, fillI: s.fillI, exitI: s.exitI, dir: s.dir, entry: s.entry, exit: s.exit, ref: s.ref,
            risk: s.risk, r: s.r, gross: s.gross, cost: s.cost, outcome: s.outcome, bars: s.bars,
            mfeR: s.mfeR, maeR: s.maeR, nights: s.nights,
        };
    }
    if (st === S_EXPIRED) return { outcome: 'expired', r: 0 };
    return null;
}

module.exports = {
    simulate, simulateInto, nightsBetween,
    S_TRADE, S_EXPIRED, S_GAP, S_END_PENDING, S_END_OPEN,
    BAR_MS, MAX_GAP_MS,
};
