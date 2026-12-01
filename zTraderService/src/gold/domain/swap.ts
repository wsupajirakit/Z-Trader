/**
 * What the broker charges or pays for holding a position through the daily rollover, as the symbol
 * details report it. It is read at start-up and logged, so that the rates can be checked against
 * the swaps the trade ledger books (1 Dec 2026: USDJPY long +0.84 pip per lot and night, GBPUSD
 * about -0.4 pip either side).
 *
 * A swing trade is held through about 7 swap nights (5 with a near exit), so the swap of its side
 * is a known cost or income of that trade, and the replay never counted it
 * (docs/strategy-research.md, addendum F). swapCost() turns it into a share of the rule's stop
 * distance; the loop skips a swing or position trade whose side costs more than
 * GOLD_SWAP_MAX_COST_R of it. A negative rate is read as a charge and a positive one as income,
 * as the ledger books them.
 */
type Num = number | string | { toString(): string } | null | undefined;
const num = (v: Num) => (typeof v === 'number' ? v : Number(v?.toString?.() ?? v ?? 0));

export interface SwapRates {
    /** per night for a long / a short position, sign and size as the broker reports them */
    long: number;
    short: number;
    /** ProtoOASwapCalculationType: pips per lot, or percent a year */
    unit: 'pips' | 'percent';
    /** ProtoOADayOfWeek on which the swap is charged three times; null when not reported */
    tripleDay: string | number | null;
}

export function readSwap(
    sym:
        | { swapLong?: Num; swapShort?: Num; swapCalculationType?: unknown; swapRollover3Days?: unknown }
        | null
        | undefined,
): SwapRates | null {
    if (sym?.swapLong == null && sym?.swapShort == null) return null;
    const t = sym.swapCalculationType;
    const day = sym.swapRollover3Days;
    return {
        long: num(sym.swapLong),
        short: num(sym.swapShort),
        unit: t === 1 || t === 'PERCENTAGE' ? 'percent' : 'pips',
        tripleDay: typeof day === 'string' || typeof day === 'number' ? day : null,
    };
}

/** swap nights a trade of the mode is typically held through (replay 2018-2026, Wednesday counted three times) */
export const SWAP_NIGHTS: Partial<Record<string, number>> = { swing: 7, position: 20 };

/** a rate above this many percent of the price a year is not a swap rate: the unit was misread */
const MAX_PLAUSIBLE_YEARLY = 0.1;

/**
 * What holding this side costs over `nights`, in pips and as a share of the rule's stop distance
 * (positive = a cost, negative = income). null when the rate cannot be trusted: none reported, or
 * a size that no swap has (then the trade is not judged by it).
 */
export function swapCost(
    rates: SwapRates | null | undefined,
    side: 'BUY' | 'SELL',
    entry: number,
    ruleStop: number,
    pip: number,
    nights: number,
): { pips: number; costR: number } | null {
    if (!rates) return null;
    const rate = side === 'BUY' ? rates.long : rates.short;
    const dist = Math.abs(entry - ruleStop);
    if (!Number.isFinite(rate) || !(entry > 0) || !(dist > 0) || !(pip > 0)) return null;
    // price units per night
    const perNight = rates.unit === 'percent' ? ((rate / 100) * entry) / 365 : rate * pip;
    if ((Math.abs(perNight) * 365) / entry > MAX_PLAUSIBLE_YEARLY) return null;
    const cost = -perNight * nights;
    return { pips: cost / pip, costR: cost / dist };
}
