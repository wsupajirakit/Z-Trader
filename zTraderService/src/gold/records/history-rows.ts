/**
 * The rows and sums of the trade analytics, worked out from what the broker and the order records
 * say. No broker, no database here: the service hands in the deals of the period, the order record
 * of each position and the 4h trend of each instrument.
 *
 * One row per closing deal. The instrument is the deal's own; a deal on a symbol the bot has no
 * profile for is left out and counted. A position's opening time is its opening deal in the same
 * list (the broker's closing detail carries the entry price but not the entry time).
 */
import type { InstrumentProfile } from '../domain/instruments';

export type H4Trend = 'UP' | 'DOWN' | 'n/a';
/**
 * What closed a trade.
 *
 * SL, TP = at the stop or the target it was opened with. TIME, REVIEW = the bot closed it itself
 * (its order record carries the moment it asked).
 *
 * The rest needs the trade ledger, which read the broker's closing order when the close happened:
 * MANUAL = a market close the bot did not ask for (the dashboard, the broker's app, "Close all").
 * A stop order that filled away from the first stop is a stop that was moved after the entry:
 * LOCK = the lock at entry +0.1R that goes in at +1R, TRAIL = the stop that follows 0.75R behind
 * the price from +1.5R, TIGHTENED = a stop a trade review moved closer, MOVED = moved by something
 * the records do not name.
 *
 * other = not at a level on record, and the ledger has no closing order for it (the trade closed
 * while the service was not connected). n/a = no order record of the bot, or one without levels.
 */
export type ExitKind =
    'SL' | 'TP' | 'TIME' | 'REVIEW' | 'LOCK' | 'TRAIL' | 'TIGHTENED' | 'MOVED' | 'MANUAL' | 'other' | 'n/a';

/** the bot's own management of an open position (gold-automate, lockAndTrail), in R of the first stop */
const LOCK_R = 0.1;
const TRAIL_BEHIND_R = 0.75;

export interface TradeRow {
    closed_utc: string;
    position_id: number;
    instrument: string;
    side: 'BUY' | 'SELL'; // position side
    lots: number;
    entry: number;
    close: number;
    gross_usd: number;
    net_usd: number; // gross + commission + swap
    strategy: string; // from the order record (GOLD_AI / SONIC / SCALPER / unknown)
    h4_trend: H4Trend; // EMA20 vs EMA50 on the instrument's H4 when the position was opened
    with_trend: boolean | null; // did the position side agree with it?
    exit_kind: ExitKind;
    hold_min: number | null; // minutes from the opening deal to the close; null = the opening is not in the period read
    entry_reason: string | null;
    playbook: string | null;
    archive_file: string | null;
    risk_profile: string | null;
    config_hash: string | null;
}

export interface TradeAgg {
    trades: number;
    wins: number;
    losses: number;
    winrate: number; // whole percent
    net_usd: number;
}

/** the part of an order record the analytics read */
export interface HistoryOrder {
    stopLoss?: number | null;
    takeProfit?: number | null;
    strategy?: string | null;
    mode?: string | null;
    reason?: string | null;
    message?: string | null;
    playbookRef?: string | null;
    archiveFile?: string | null;
    riskProfile?: string | null;
    configHash?: string | null;
    timeExitAt?: Date | string | null;
    reviewCloseAt?: Date | string | null;
    /** every trade review of the order (domain/trade-review.ts): an applied TIGHTEN moved the stop */
    reviews?: Array<Record<string, unknown>> | null;
}

/** what is known about a close besides the order record */
export interface CloseContext {
    /** the position's entry price and side: the lock and the trail are counted from them */
    entry?: number;
    side?: 'BUY' | 'SELL';
    /** the trade ledger's reading of the broker's closing order: SL or TP = that order filled, MANUAL = a market close */
    ledger?: string | null;
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any -- broker payloads: numbers may arrive as Long
type Deal = any;

const num = (v: unknown): number =>
    typeof v === 'number' ? v : Number((v as { toString?: () => string })?.toString?.() ?? v ?? 0);
const round2 = (n: number) => Math.round(n * 100) / 100;

/** the bot asked for the close and the close followed within two minutes (as the trade ledger reads it) */
function followed(asked: Date | string | null | undefined, closeTs: number): boolean {
    const at = asked ? new Date(asked).getTime() : 0;
    const dt = closeTs - at;
    return at > 0 && dt >= -5_000 && dt <= 120_000;
}

/** when each position was opened: its first deal in the list that closes nothing */
export function openedAtByPosition(deals: Deal[]): Map<number, number> {
    const out = new Map<number, number>();
    for (const d of deals) {
        if (d?.closePositionDetail) continue;
        const pos = num(d.positionId);
        const ts = num(d.executionTimestamp);
        if (!pos || !ts) continue;
        const seen = out.get(pos);
        if (seen === undefined || ts < seen) out.set(pos, ts);
    }
    return out;
}

/** the stop the last trade review that moved it left behind */
function reviewStop(reviews: HistoryOrder['reviews']): number | null {
    for (const r of [...(reviews ?? [])].reverse()) {
        if (r?.action === 'TIGHTEN' && r.applied === true && typeof r.new_stop === 'number') return r.new_stop;
    }
    return null;
}

export function exitKind(
    order: HistoryOrder | undefined,
    closePx: number,
    closeTs: number,
    pip: number,
    ctx: CloseContext = {},
): ExitKind {
    if (!order) return 'n/a';
    if (followed(order.timeExitAt, closeTs)) return 'TIME';
    if (followed(order.reviewCloseAt, closeTs)) return 'REVIEW';
    if (!order.stopLoss && !order.takeProfit) return 'n/a';
    if (ctx.ledger === 'MANUAL') return 'MANUAL';
    // spread and slippage: six pips, or 0.04% of the price where that is more (gold: about $1.5)
    const tol = Math.max(pip * 6, closePx * 0.0004);
    const stopFilled = ctx.ledger === 'SL';
    const dir = ctx.side === 'BUY' ? 1 : ctx.side === 'SELL' ? -1 : 0;
    const entry = ctx.entry ?? 0;
    const risk = dir && entry && order.stopLoss ? dir * (entry - order.stopLoss) : 0;
    // only the bot's own positions get the lock and the trail
    const managed = order.strategy === 'GOLD_AI' && risk > 0;

    // the levels the close can have happened at: the nearest one within the tolerance is it
    const levels: Array<[ExitKind, number]> = [];
    if (order.stopLoss && ctx.ledger !== 'TP') levels.push(['SL', order.stopLoss]);
    if (order.takeProfit && !stopFilled) levels.push(['TP', order.takeProfit]);
    if (stopFilled) {
        // a stop order filled: besides the first stop, it can be one that was moved since
        const tightened = reviewStop(order.reviews);
        if (tightened) levels.push(['TIGHTENED', tightened]);
        if (managed) levels.push(['LOCK', entry + dir * LOCK_R * risk]);
    }
    let best: ExitKind | null = null;
    let bestGap = tol;
    for (const [kind, level] of levels) {
        const gap = Math.abs(closePx - level);
        if (gap <= bestGap) {
            best = kind;
            bestGap = gap;
        }
    }
    if (best) return best;
    if (ctx.ledger === 'TP') return 'TP';
    if (!stopFilled) return 'other';
    // a moved stop at none of the levels on record: the trail never sits nearer than 0.75R to the entry
    return managed && dir * (closePx - entry) >= TRAIL_BEHIND_R * risk - tol ? 'TRAIL' : 'MOVED';
}

export function buildRows(input: {
    /** every deal of the period, opening and closing */
    deals: Deal[];
    profileOf: (symbolId: number) => InstrumentProfile | null;
    orderOf: (positionId: number) => HistoryOrder | undefined;
    trendAt: (instrument: string, ts: number) => H4Trend;
    /** one instrument's rows only; left out = every instrument with a profile */
    only?: string | null;
    /** the trade ledger's close reason of a position, where the caller has the ledger */
    closedBy?: (positionId: number) => string | null | undefined;
}): { rows: TradeRow[]; skipped: number } {
    const opened = openedAtByPosition(input.deals);
    const rows: TradeRow[] = [];
    let skipped = 0;
    for (const d of input.deals) {
        const det = d?.closePositionDetail;
        if (!det) continue;
        const p = input.profileOf(num(d.symbolId));
        if (!p) {
            skipped++;
            continue;
        }
        if (input.only && p.key !== input.only) continue;
        const positionId = num(d.positionId);
        const divisor = Math.pow(10, num(d.moneyDigits) || 2);
        // the closing deal's side is the opposite of the position's
        const side: 'BUY' | 'SELL' = num(d.tradeSide) === 1 ? 'SELL' : 'BUY';
        const closeTs = num(d.executionTimestamp);
        const openTs = opened.get(positionId) ?? null;
        const order = input.orderOf(positionId);
        const closePx = num(d.executionPrice);
        const trend = openTs ? input.trendAt(p.key, openTs) : 'n/a';
        rows.push({
            closed_utc: new Date(closeTs).toISOString(),
            position_id: positionId,
            instrument: p.key,
            side,
            lots: num(d.volume) / (p.unitsPerLot * 100), // deal volume is in hundredths of a unit
            entry: num(det.entryPrice),
            close: closePx,
            gross_usd: round2(num(det.grossProfit) / divisor),
            net_usd: round2((num(det.grossProfit) + num(det.commission) + num(det.swap)) / divisor),
            strategy: order?.strategy || order?.mode || 'unknown',
            h4_trend: trend,
            with_trend: trend === 'n/a' ? null : (trend === 'UP') === (side === 'BUY'),
            exit_kind: exitKind(order, closePx, closeTs, p.pip, {
                entry: num(det.entryPrice),
                side,
                ledger: input.closedBy?.(positionId),
            }),
            hold_min: openTs && closeTs >= openTs ? Math.round((closeTs - openTs) / 60_000) : null,
            entry_reason: order?.reason || order?.message || null,
            playbook: order?.playbookRef || null,
            archive_file: order?.archiveFile || null,
            risk_profile: order?.riskProfile || null,
            config_hash: order?.configHash || null,
        });
    }
    rows.sort((a, b) => b.closed_utc.localeCompare(a.closed_utc));
    return { rows, skipped };
}

export function aggregate(rows: TradeRow[]): TradeAgg {
    const wins = rows.filter((r) => r.net_usd > 0).length;
    return {
        trades: rows.length,
        wins,
        losses: rows.filter((r) => r.net_usd < 0).length,
        winrate: rows.length ? Math.round((wins / rows.length) * 100) : 0,
        net_usd: round2(rows.reduce((s, r) => s + r.net_usd, 0)),
    };
}

function groupBy(rows: TradeRow[], key: (r: TradeRow) => string): Record<string, TradeAgg> {
    const out: Record<string, TradeAgg> = {};
    for (const k of new Set(rows.map(key))) out[k] = aggregate(rows.filter((r) => key(r) === k));
    return out;
}

export function summarize(rows: TradeRow[]) {
    return {
        summary: aggregate(rows),
        with_h4_trend: aggregate(rows.filter((r) => r.with_trend === true)),
        against_h4_trend: aggregate(rows.filter((r) => r.with_trend === false)),
        by_strategy: groupBy(rows, (r) => r.strategy),
        by_side: {
            BUY: aggregate(rows.filter((r) => r.side === 'BUY')),
            SELL: aggregate(rows.filter((r) => r.side === 'SELL')),
        },
        by_instrument: groupBy(rows, (r) => r.instrument),
    };
}
