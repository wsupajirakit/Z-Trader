/**
 * The export of the trade log: every trade of a filter with everything the bot stored about it, as
 * one JSON document (the full form) or as CSV (one flat row a trade, for a spreadsheet).
 *
 * Pure: it shapes the rows it is given. Reading them is TradesService.exportData().
 *
 * What may leave the server is decided HERE and nowhere else: `exportSafe()` is the last step of
 * every export, whoever asks for it (the dashboard, or a data key on the research routes). It drops
 *  - the broker's raw payloads (`rawResponse`), which can carry the account id,
 *  - every field that names an account (`accountId`, `ctidTraderAccountId`, `account`, ...),
 *  - every field whose name looks like a credential (token, secret, password, API key, cookie),
 *  - and, in a map of saved settings (`overrides`), every entry whose name holds KEY, TOKEN,
 *    SECRET or PASS.
 * It works on names, at any depth, so a field added to a record later is covered without a change here.
 */
import { tradeWhy, type TradeWhy } from './trade-why';

type Rec = Record<string, unknown>;
const isObj = (v: unknown): v is Rec => !!v && typeof v === 'object' && !Array.isArray(v) && !(v instanceof Date);

/** the most trades (and the most cancelled orders) one export holds; more is cut, newest kept, and said */
export const EXPORT_MAX_ROWS = 5_000;

/** fields that never leave, by exact name (compared without case, `_` and `-`) */
const FORBIDDEN_NAMES = new Set(
    [
        'rawResponse',
        'winLoseResultRaw',
        'accountId',
        'ctidTraderAccountId',
        'traderLogin',
        'account',
        'brokerName',
        '__v',
    ].map((k) => k.toLowerCase()),
);
/** ...and by what the name looks like */
const SECRET_NAME = /token|secret|passw|passphrase|api[_-]?key|apikey|authorization|cookie|credential/i;
/** a settings map (environment names → value): the stricter test of round-context.ts, on its entries */
const SETTINGS_MAPS = new Set(['overrides']);
const SECRET_SETTING = /KEY|TOKEN|SECRET|PASS/i;

const plainName = (k: string) => k.replace(/[_-]/g, '').toLowerCase();

/** a copy of `value` without anything that must not leave the server (see the file comment) */
export function exportSafe<T>(value: T): T {
    return strip(value, false) as T;
}

function strip(value: unknown, settingsMap: boolean): unknown {
    if (Array.isArray(value)) return value.map((v) => strip(v, false));
    if (value instanceof Date) return value.toISOString();
    if (!isObj(value)) return value;
    const out: Rec = {};
    for (const [k, v] of Object.entries(value)) {
        if (FORBIDDEN_NAMES.has(plainName(k)) || SECRET_NAME.test(k)) continue;
        if (settingsMap && SECRET_SETTING.test(k)) continue;
        out[k] = strip(v, SETTINGS_MAPS.has(k));
    }
    return out;
}

// ---------------- the document ----------------

export interface ExportFilter {
    /** opened at or after it (ms); absent = from the first trade */
    from?: number;
    /** opened before it (ms); absent = up to now */
    to?: number;
    /** only these instruments; absent or empty = every instrument */
    symbols?: string[];
}

/** a ledger row as the export reads it (lean, straight from the collection) */
export interface ExportTradeRow {
    positionId: number;
    symbol: string;
    symbolId?: number;
    side: 'BUY' | 'SELL';
    lots: number;
    digits: number;
    entry: number;
    stopLoss?: number;
    takeProfit?: number;
    openedAt: Date | string;
    status: 'OPEN' | 'CLOSED';
    closedAt?: Date | string;
    closePrice?: number;
    closeReason?: string;
    closedLots?: number;
    grossUsd?: number;
    commissionUsd?: number;
    swapUsd?: number;
    netUsd?: number;
    orderUuid?: string;
    mode?: string;
    strategy?: string;
}

export interface ExportedTrade {
    position_id: number;
    symbol: string;
    side: 'BUY' | 'SELL';
    lots: number;
    digits: number;
    status: 'OPEN' | 'CLOSED';
    opened_at: string;
    closed_at: string | null;
    entry: number;
    /** the stop and target the position has now (or had when it closed) */
    stop_loss: number | null;
    take_profit: number | null;
    close_price: number | null;
    /** TP / SL / MANUAL / TIME / REVIEW; null = open, or closed while nobody was listening */
    close_reason: string | null;
    closed_lots: number;
    gross_usd: number;
    commission_usd: number;
    swap_usd: number;
    net_usd: number;
    mode: string | null;
    strategy: string | null;
    order_uuid: string | null;
    /** the stop the order was sent with, and the dollars at risk the lot was sized for */
    initial_stop: number | null;
    risk_usd: number | null;
    /** the result in multiples of the first stop distance; null = open, or no first stop is known */
    r_multiple: number | null;
    /** why it was opened, and every trade review of it (trade-why.ts) */
    why: TradeWhy;
    /** the settings of the round that sent the order (RoundTrace.config); null = not stored */
    round_config: unknown;
}

export interface ExportedCancelledOrder {
    order_uuid: string;
    order_id: number | null;
    symbol: string;
    side: 'BUY' | 'SELL';
    lots: number;
    order_type: string | null;
    entry: number | null;
    stop_loss: number | null;
    take_profit: number | null;
    sent_at: string | null;
    cancelled_at: string | null;
    mode: string | null;
    /** why the bot cancelled it, in its words */
    cancel_reason: string | null;
    why: TradeWhy;
    round_config: unknown;
}

export interface TradeExport {
    export: {
        kind: 'ztrader.trade-log';
        schema: 1;
        generated_at: string;
        app_version: string | null;
    };
    filter: {
        in_words: string;
        from: string | null;
        to: string | null;
        from_ms: number | null;
        to_ms: number | null;
        symbols: string[] | null;
    };
    counts: {
        trades: number;
        cancelled_orders: number;
        /** true = more than `row_limit` rows matched: the newest are here, the rest were cut */
        trades_truncated: boolean;
        cancelled_orders_truncated: boolean;
        row_limit: number;
    };
    /** the totals and the figures of the whole filter, as the trade log shows them */
    summary: unknown;
    stats: unknown;
    trades: ExportedTrade[];
    cancelled_orders: ExportedCancelledOrder[];
}

const iso = (v: unknown): string | null => {
    if (v instanceof Date) return Number.isNaN(v.getTime()) ? null : v.toISOString();
    if (typeof v === 'string' && v && Number.isFinite(Date.parse(v))) return new Date(v).toISOString();
    return null;
};
const numOr = (v: unknown, dflt: number | null = null): number | null =>
    typeof v === 'number' && Number.isFinite(v) ? v : dflt;
const strOr = (v: unknown): string | null => (typeof v === 'string' && v ? v : null);
const round = (n: number, places: number) => Math.round(n * 10 ** places) / 10 ** places;

/** "Trades opened from 2026-12-01 00:00 UTC up to 2026-12-08 00:00 UTC · EURUSD, XAUUSD" */
export function filterInWords(f: ExportFilter): string {
    const at = (ms: number) => `${new Date(ms).toISOString().slice(0, 16).replace('T', ' ')} UTC`;
    const days =
        f.from && f.to
            ? `from ${at(f.from)} up to ${at(f.to)}`
            : f.from
              ? `from ${at(f.from)}`
              : f.to
                ? `up to ${at(f.to)}`
                : 'on any day';
    const symbols = f.symbols?.length ? [...f.symbols].sort().join(', ') : 'every instrument';
    return `Trades opened ${days} · ${symbols}`;
}

/** "ztrader-trades_2026-12-01_2026-12-08_EURUSD+XAUUSD": the file an export is saved as, without its extension */
export function exportFileName(f: ExportFilter): string {
    const day = (ms: number) => new Date(ms).toISOString().slice(0, 10);
    // `to` is exclusive: a range of whole days ends on the day before it
    const days = f.from || f.to ? `${f.from ? day(f.from) : 'start'}_${f.to ? day(f.to - 1) : 'now'}` : 'all-days';
    const symbols = f.symbols?.length
        ? [...f.symbols]
              .sort()
              .join('+')
              .replace(/[^A-Za-z0-9+._-]/g, '')
              .slice(0, 80)
        : 'all-symbols';
    return `ztrader-trades_${days}_${symbols}`;
}

/** the result in multiples of the first stop distance: the move of the price over the distance to the stop it was sent with */
function rMultiple(t: ExportTradeRow, initialStop: number | null): number | null {
    if (t.status !== 'CLOSED' || initialStop == null || t.closePrice == null) return null;
    const risk = Math.abs(t.entry - initialStop);
    if (!(risk > 0)) return null;
    const move = (t.closePrice - t.entry) * (t.side === 'BUY' ? 1 : -1);
    return round(move / risk, 2);
}

const roundConfig = (order: unknown): unknown => {
    const ctx = isObj(order) && isObj(order.context) ? order.context : null;
    return ctx && isObj(ctx.config) ? ctx.config : null;
};

export function exportedTrade(t: ExportTradeRow, order: unknown): ExportedTrade {
    const why = tradeWhy(order);
    const initialStop = why.decided.sl;
    return {
        position_id: t.positionId,
        symbol: t.symbol,
        side: t.side,
        lots: t.lots,
        digits: t.digits,
        status: t.status,
        opened_at: iso(t.openedAt) ?? '',
        closed_at: iso(t.closedAt),
        entry: t.entry,
        stop_loss: numOr(t.stopLoss),
        take_profit: numOr(t.takeProfit),
        close_price: numOr(t.closePrice),
        close_reason: strOr(t.closeReason),
        closed_lots: numOr(t.closedLots, 0) ?? 0,
        gross_usd: round(numOr(t.grossUsd, 0) ?? 0, 2),
        commission_usd: round(numOr(t.commissionUsd, 0) ?? 0, 2),
        swap_usd: round(numOr(t.swapUsd, 0) ?? 0, 2),
        net_usd: round(numOr(t.netUsd, 0) ?? 0, 2),
        mode: strOr(t.mode) ?? why.mode,
        strategy: strOr(t.strategy),
        order_uuid: strOr(t.orderUuid) ?? why.order_uuid,
        initial_stop: initialStop,
        risk_usd: why.sizing?.risk_usd ?? null,
        r_multiple: rMultiple(t, initialStop),
        why,
        round_config: roundConfig(order),
    };
}

export function exportedCancelledOrder(o: Rec): ExportedCancelledOrder {
    return {
        order_uuid: strOr(o.uuid) ?? '',
        order_id: numOr(o.orderId),
        symbol: strOr(o.symbol) ?? '',
        side: o.side === 'BUY' ? 'BUY' : 'SELL',
        lots: numOr(o.volume, 0) ?? 0,
        order_type: strOr(o.orderType),
        entry: numOr(o.price),
        stop_loss: numOr(o.stopLoss),
        take_profit: numOr(o.takeProfit),
        sent_at: iso(o.createdAt),
        // records from before the time was kept: the cancel was the last change of the record
        cancelled_at: iso(o.cancelledAt) ?? iso(o.updatedAt),
        mode: strOr(o.mode),
        cancel_reason: strOr(o.cancelReason),
        why: tradeWhy(o),
        round_config: roundConfig(o),
    };
}

export function buildTradeExport(input: {
    filter: ExportFilter;
    generatedAt: Date;
    appVersion: string | null;
    summary: unknown;
    stats: unknown;
    trades: ExportedTrade[];
    cancelled: ExportedCancelledOrder[];
    tradesTruncated: boolean;
    cancelledTruncated: boolean;
}): TradeExport {
    const f = input.filter;
    return exportSafe({
        export: {
            kind: 'ztrader.trade-log',
            schema: 1,
            generated_at: input.generatedAt.toISOString(),
            app_version: input.appVersion,
        },
        filter: {
            in_words: filterInWords(f),
            from: f.from ? new Date(f.from).toISOString() : null,
            to: f.to ? new Date(f.to).toISOString() : null,
            from_ms: f.from ?? null,
            to_ms: f.to ?? null,
            symbols: f.symbols?.length ? [...f.symbols].sort() : null,
        },
        counts: {
            trades: input.trades.length,
            cancelled_orders: input.cancelled.length,
            trades_truncated: input.tradesTruncated,
            cancelled_orders_truncated: input.cancelledTruncated,
            row_limit: EXPORT_MAX_ROWS,
        },
        summary: input.summary,
        stats: input.stats,
        trades: input.trades,
        cancelled_orders: input.cancelled,
    });
}

// ---------------- CSV ----------------

/** one flat row a trade: the columns of the table, then what the bot stored about the order */
const CSV_COLUMNS: Array<[string, (t: ExportedTrade) => unknown]> = [
    ['position_id', (t) => t.position_id],
    ['symbol', (t) => t.symbol],
    ['side', (t) => t.side],
    ['lots', (t) => t.lots],
    ['status', (t) => t.status],
    ['opened_at', (t) => t.opened_at],
    ['closed_at', (t) => t.closed_at],
    ['entry', (t) => t.entry],
    ['stop_loss', (t) => t.stop_loss],
    ['take_profit', (t) => t.take_profit],
    ['close_price', (t) => t.close_price],
    ['close_reason', (t) => t.close_reason],
    ['gross_usd', (t) => t.gross_usd],
    ['commission_usd', (t) => t.commission_usd],
    ['swap_usd', (t) => t.swap_usd],
    ['net_usd', (t) => t.net_usd],
    ['mode', (t) => t.mode],
    ['strategy', (t) => t.strategy],
    ['playbook', (t) => t.why.decided.playbook],
    ['confidence', (t) => t.why.decided.confidence],
    ['ai_verdict', (t) => t.why.ai?.verdict ?? null],
    ['session', (t) => t.why.session?.name ?? null],
    ['risk_usd', (t) => t.risk_usd],
    ['initial_stop', (t) => t.initial_stop],
    ['r_multiple', (t) => t.r_multiple],
    ['reviews', (t) => t.why.reviews.length],
    ['risk_profile', (t) => t.why.settings.risk_profile],
    ['order_uuid', (t) => t.order_uuid],
    ['reason', (t) => t.why.decided.reason],
];

/**
 * One CSV field (RFC 4180): quoted when it holds a comma, a quote or a line break, quotes doubled.
 * A text that a spreadsheet would run as a formula (it starts with = + - @, a tab or a carriage
 * return) gets a leading apostrophe; numbers are written as they are, a minus sign included.
 */
export function csvField(v: unknown): string {
    if (v === null || v === undefined) return '';
    if (typeof v === 'number') return Number.isFinite(v) ? String(v) : '';
    if (typeof v === 'boolean') return v ? 'true' : 'false';
    let s = typeof v === 'string' ? v : JSON.stringify(v);
    if (/^[=+\-@\t\r]/.test(s)) s = `'${s}`;
    return /[",\r\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}

export function tradesCsv(trades: ExportedTrade[]): string {
    const safe = exportSafe(trades);
    const lines = [CSV_COLUMNS.map(([name]) => name).join(',')];
    for (const t of safe) lines.push(CSV_COLUMNS.map(([, get]) => csvField(get(t))).join(','));
    // CRLF, as the format asks and as spreadsheets expect
    return `${lines.join('\r\n')}\r\n`;
}
