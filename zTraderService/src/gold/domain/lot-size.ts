/** The lot step of the instruments the bot trades, which is also the smallest lot. */
export const LOT_STEP = 0.01;

const toStep = (lots: number): number => Math.round(lots * 100) / 100;

/**
 * The lot of an order, from the lot its risk budget works out to: the nearest step, never below
 * one step.
 *
 * The nearest step is the next one up half the time, and on a small budget that decided whether
 * the trade was taken at all: $5 on a 31-pip EURUSD stop is 0.016 lot, 0.02 once rounded, $6.20
 * at risk. The budget check allows 1.2 x the budget and refused it, although 0.01 lot costs $3.10.
 * Until 8 Dec 2026 that trade was skipped as over the budget: 4-12% of the intraday fills of an FX
 * pair at a $5 budget (tools/replay/slot_rule.py). So when the rounded lot would cost more than
 * `maxRiskUsd`, the lot steps down while a smaller one exists. A trade that fitted keeps its lot.
 *
 * @param usdPerLot what the stop costs at 1 lot; null when the lot is not sized by risk
 * @param maxRiskUsd the most the trade may risk (the budget x its tolerance); null = nearest step
 */
export function orderLots(rawLots: number, usdPerLot: number | null, maxRiskUsd: number | null): number {
    let lots = Math.max(LOT_STEP, toStep(rawLots));
    if (usdPerLot != null && maxRiskUsd != null) {
        while (lots > LOT_STEP && lots * usdPerLot > maxRiskUsd) lots = toStep(lots - LOT_STEP);
    }
    return lots;
}
