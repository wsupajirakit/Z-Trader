/**
 * What is already working at the broker for one instrument, read from a cTrader reconcile:
 * pending entry orders (limit/stop that has not filled) and open positions. Used to refuse a new
 * order that repeats a setup already in place.
 *
 * Measured 3 Nov 2026 on DEMO: the scalp round re-sent the same GBPUSD BUY LIMIT @1.34176 every
 * five minutes (5 orders, none cancelled), and scalp + intraday both sent EURUSD @1.1197; they all
 * filled within the same second. The duplicate test below compares side and price only, so it holds
 * whether or not the broker echoes clientOrderId back in the reconcile.
 */
type Num = number | string | { toString(): string } | null | undefined;
const num = (v: Num) => (typeof v === 'number' ? v : Number(v?.toString?.() ?? v ?? 0));
const isBuy = (side: unknown) => side === 1 || side === 'BUY';

export interface WorkingEntry {
    kind: 'pending' | 'position';
    id: number;
    side: 'BUY' | 'SELL';
    price: number;
    clientOrderId: string;
}

export interface ReconcileLike {
    position?: Array<{ positionId?: Num; price?: Num; tradeData?: { symbolId?: Num; tradeSide?: unknown } }>;
    order?: Array<{
        orderId?: Num;
        closingOrder?: boolean;
        limitPrice?: Num;
        stopPrice?: Num;
        clientOrderId?: string;
        tradeData?: { symbolId?: Num; tradeSide?: unknown };
    }>;
}

/**
 * Entry price of a pending order. A decoded reconcile gives an unset price as 0, not as undefined,
 * so `limitPrice ?? stopPrice` read every resting STOP order as price 0: the duplicate test could
 * never match one, and the exposure summary showed it "@ 0".
 */
export function pendingPrice(o: { limitPrice?: Num; stopPrice?: Num }): number {
    return num(o.limitPrice) || num(o.stopPrice);
}

export function workingEntries(rec: ReconcileLike | null | undefined, symbolId: number): WorkingEntry[] {
    const out: WorkingEntry[] = [];
    for (const o of rec?.order ?? []) {
        if (o.closingOrder || num(o.tradeData?.symbolId) !== symbolId) continue;
        out.push({
            kind: 'pending',
            id: num(o.orderId),
            side: isBuy(o.tradeData?.tradeSide) ? 'BUY' : 'SELL',
            price: pendingPrice(o),
            clientOrderId: String(o.clientOrderId ?? ''),
        });
    }
    for (const p of rec?.position ?? []) {
        if (num(p.tradeData?.symbolId) !== symbolId) continue;
        out.push({
            kind: 'position',
            id: num(p.positionId),
            side: isBuy(p.tradeData?.tradeSide) ? 'BUY' : 'SELL',
            price: num(p.price),
            clientOrderId: '',
        });
    }
    return out;
}

/** a working order or position on the same side whose price is within `tolerance` of the new entry */
export function duplicateOf(
    entries: readonly WorkingEntry[],
    side: 'BUY' | 'SELL',
    entry: number,
    tolerance: number,
): WorkingEntry | undefined {
    return entries.find((e) => e.side === side && Math.abs(e.price - entry) <= tolerance);
}

/** an order this process has just sent */
export interface SentOrder {
    uuid: string;
    symbolId: number;
    at: number;
}

/**
 * Exposures (open positions + pending orders) a new order must be checked against, for one symbol
 * and for every symbol `isKnown` accepts: what the reconcile shows, minus the orders the new one
 * replaces, plus the orders sent less than `windowMs` ago that the reconcile does not show yet.
 * A pending order is recognised by its clientOrderId. A market order has none on its position, so
 * for `windowMs` it may be counted twice — the count errs towards "full", never towards "free".
 */
export function exposuresNow(
    rec: ReconcileLike | null | undefined,
    symbolId: number,
    isKnown: (symbolId: number) => boolean,
    replacedOrderIds: readonly number[],
    sent: readonly SentOrder[],
    now: number,
    windowMs: number,
): { symbol: number; total: number } {
    let symbol = 0;
    let total = 0;
    const add = (id: number) => {
        if (id === symbolId) symbol++;
        if (isKnown(id)) total++;
    };
    const shown = new Set<string>();
    for (const p of rec?.position ?? []) add(num(p.tradeData?.symbolId));
    for (const o of rec?.order ?? []) {
        if (o.clientOrderId) shown.add(String(o.clientOrderId));
        if (replacedOrderIds.includes(num(o.orderId))) continue;
        add(num(o.tradeData?.symbolId));
    }
    for (const s of sent) {
        // cTrader keeps 50 characters of a clientOrderId
        if (now - s.at > windowMs || shown.has(s.uuid.slice(0, 50))) continue;
        add(s.symbolId);
    }
    return { symbol, total };
}
