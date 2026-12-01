/**
 * Optional exit shape of a mode: where the order's target and stop go, in multiples of the rule's
 * own stop distance. "0.5:2" = target at 0.5x and stop at 2x that distance.
 *
 * Why it exists: a nearer target makes most trades close in profit (64-85% in the replay instead
 * of about 50%). It does NOT make the mode earn more: the losing trades become two to four times
 * the size of the winning ones, and the mean result stays where it was or falls
 * (docs/strategy-research.md, addenda F and G). It is a choice of how the results look, switched
 * on per mode with GOLD_EXIT_<MODE>; unset, the rule's own levels are used.
 *
 * The lot size follows the stop that is really sent, so the money at risk per trade does not
 * change. Break-even (+1R) and trailing (+1.5R) are counted on that stop too, so they are never
 * reached while the target is nearer than the stop.
 */
export interface ExitShape {
    /** target distance, in multiples of the rule's stop distance */
    targetR: number;
    /** stop distance, in multiples of the rule's stop distance */
    stopMult: number;
}

/** "0.5:2" -> { targetR: 0.5, stopMult: 2 }; "", "standard" or anything out of range -> null (the rule's own levels) */
export function parseExitShape(text: string | null | undefined): ExitShape | null {
    const m = /^(\d+(?:\.\d+)?):(\d+(?:\.\d+)?)$/.exec(String(text ?? '').trim());
    if (!m) return null;
    const targetR = Number(m[1]);
    const stopMult = Number(m[2]);
    if (!(targetR >= 0.1 && targetR <= 5) || !(stopMult >= 0.5 && stopMult <= 4)) return null;
    return { targetR, stopMult };
}

/** the stop and target an order goes out with, from the price it enters at and the rule's stop */
export function shapedLevels(entry: number, ruleStop: number, shape: ExitShape): { sl: number; tp: number } {
    const dist = entry - ruleStop; // positive for a buy, negative for a sell
    return { sl: entry - shape.stopMult * dist, tp: entry + shape.targetR * dist };
}
