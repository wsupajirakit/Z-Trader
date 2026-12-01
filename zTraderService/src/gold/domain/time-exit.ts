/**
 * Time exit of a scalp position: flat at a fixed New York time on the day it was opened.
 *
 * A scalp #2 is a trade on the London morning. Without a time exit it stays open until its stop or
 * target, overnight and over the weekend (27 Nov 2026: a USDJPY scalp ran to the Sunday reopen).
 * On 2018-2024 broker bars a flat at 16:50 New York changed the result by +0.003 to +0.012R per
 * trade (docs/strategy-research.md, addendum E): no edge, and no measurable cost.
 * 16:50 is before the 16:55-18:05 rollover, when spreads widen, and before the Friday close.
 */
import { etParts } from './market-hours';

const MINUTE = 60_000;
const DAY_MIN = 24 * 60;

/** "16:50" -> 1010 minutes after midnight; "off", "" or anything else -> null (no time exit) */
export function parseFlatTime(text: string | null | undefined): number | null {
    const m = /^(\d{1,2}):(\d{2})$/.exec(String(text ?? '').trim());
    if (!m) return null;
    const h = Number(m[1]);
    const min = Number(m[2]);
    return h < 24 && min < 60 ? h * 60 + min : null;
}

/**
 * The moment (ms) a position opened at `openedAt` goes flat: `flatMin` minutes after midnight New
 * York on its opening day, or on the next day when it opened at or after that time.
 */
export function scalpFlatAt(openedAt: number, flatMin: number): number {
    const { min } = etParts(new Date(openedAt));
    let wait = flatMin - min;
    if (wait <= 0) wait += DAY_MIN;
    return openedAt - (openedAt % MINUTE) + wait * MINUTE;
}
