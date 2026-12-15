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
/** TIME and REVIEW = the bot closed it itself (its order record carries the moment it asked) */
export type ExitKind = 'SL' | 'TP' | 'TIME' | 'REVIEW' | 'other' | 'n/a';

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

export function exitKind(order: HistoryOrder | undefined, closePx: number, closeTs: number, pip: number): ExitKind {
    if (!order) return 'n/a';
    if (followed(order.timeExitAt, closeTs)) return 'TIME';
    if (followed(order.reviewCloseAt, closeTs)) return 'REVIEW';
    if (!order.stopLoss && !order.takeProfit) return 'n/a';
    // spread and slippage: six pips, or 0.04% of the price where that is more (gold: about $1.5)
    const tol = Math.max(pip * 6, closePx * 0.0004);
    if (order.stopLoss && Math.abs(closePx - order.stopLoss) <= tol) return 'SL';
    if (order.takeProfit && Math.abs(closePx - order.takeProfit) <= tol) return 'TP';
    return 'other';
}

export function buildRows(input: {
    /** every deal of the period, opening and closing */
    deals: Deal[];
    profileOf: (symbolId: number) => InstrumentProfile | null;
    orderOf: (positionId: number) => HistoryOrder | undefined;
    trendAt: (instrument: string, ts: number) => H4Trend;
    /** one instrument's rows only; left out = every instrument with a profile */
    only?: string | null;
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
            exit_kind: exitKind(order, closePx, closeTs, p.pip),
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
