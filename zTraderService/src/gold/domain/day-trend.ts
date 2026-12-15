/**
 * The side of the daily trend (addendum S of tools/research/plan.md, 15 Dec 2026).
 *
 * With the rule on for an instrument, an intraday range break of that instrument is traded only on
 * the side its daily close has moved over the last n finished daily bars: a break up is traded
 * only if the last finished daily close is above the close n bars earlier, a break down only if it
 * is below. The other side is a round without a proposal.
 *
 * On for gold at 60 days unless a setting says otherwise (RULE_DEFAULTS.day_trend), and that is the
 * owner's choice of 15 Dec 2026, not a pass. What nine years of gold say (full replays, both
 * intraday sessions, 60 days): against the rule as it trades +70.9R in 2018-2022 (p 0.003) and
 * +18.4R in 2023-2024, with four trades in ten left out; four other lookbacks (40 to 250 days) and
 * the three traded pairs point the same way. Its last registered condition failed: on 2025-2026 it
 * made 3.3R less than the rule on gold (a higher mean on a third fewer trades). What is left makes
 * about zero on gold: it removes a loss, it is not an edge.
 */
import { INSTRUMENT_KEYS } from './instruments';

const DAY_MS = 86_400_000;

export const DAY_TREND_OFF = 'off';
/** the lookbacks a setting may name, in finished daily bars (the bot already reads 300 daily bars for swing) */
export const DAY_TREND_DAYS = { min: 5, max: 250 } as const;
/** daily bars asked for beyond the lookback: the running bar, and room for a day the broker has no bar for */
export const DAY_TREND_SPARE_BARS = 10;

/** instrument key -> lookback in days; an instrument that is not in it trades both sides */
export type DayTrendRule = Readonly<Record<string, number>>;

/**
 * Reads a setting: "off" (or nothing) = no instrument, or a list like "XAUUSD=60,EURUSD=90".
 * null = unreadable (an unknown instrument, a lookback outside 5-250, anything else).
 */
export function parseDayTrend(text: unknown): DayTrendRule | null {
    if (text === undefined || text === null) return {};
    if (typeof text !== 'string') return null;
    const s = text.trim().toLowerCase();
    if (s === '' || s === DAY_TREND_OFF) return {};
    const out: Record<string, number> = {};
    for (const part of s.split(',')) {
        const m = /^\s*([a-z0-9]+)\s*=\s*(\d+)\s*$/.exec(part);
        if (!m) return null;
        const key = m[1].toUpperCase();
        const days = Number(m[2]);
        if (!(INSTRUMENT_KEYS as string[]).includes(key)) return null;
        if (days < DAY_TREND_DAYS.min || days > DAY_TREND_DAYS.max) return null;
        out[key] = days;
    }
    return out;
}

/** the setting as text, instruments in the bot's own order: "off" or "XAUUSD=60,EURUSD=90" */
export function formatDayTrend(rule: DayTrendRule): string {
    const parts = (INSTRUMENT_KEYS as string[]).filter((k) => rule[k]).map((k) => `${k}=${rule[k]}`);
    return parts.length ? parts.join(',') : DAY_TREND_OFF;
}

/**
 * The sign of the change of the daily close over the last `days` finished daily bars at `now`:
 * 1 = up, -1 = down, 0 = not known (too few bars) or no change. `bars` are oldest first. A bar
 * counts as finished 24 hours after its open, so the bar of the running day is never read.
 */
export function dayTrendSide(
    bars: ReadonlyArray<{ ts: number; close: number }>,
    days: number,
    now: number,
): 1 | -1 | 0 {
    // the last bar that had opened by `now`
    let lo = 0;
    let hi = bars.length - 1;
    let i = -1;
    while (lo <= hi) {
        const mid = (lo + hi) >> 1;
        if (bars[mid].ts <= now) {
            i = mid;
            lo = mid + 1;
        } else hi = mid - 1;
    }
    if (i >= 0 && bars[i].ts + DAY_MS > now) i--;
    if (i < 0 || i - days < 0) return 0;
    const change = bars[i].close - bars[i - days].close;
    return change > 0 ? 1 : change < 0 ? -1 : 0;
}

/** the two closes dayTrendSide compares, for a reason in words; null = not known */
export function dayTrendCloses(
    bars: ReadonlyArray<{ ts: number; close: number }>,
    days: number,
    now: number,
): { last: number; earlier: number } | null {
    let i = bars.length - 1;
    while (i >= 0 && bars[i].ts > now) i--;
    if (i >= 0 && bars[i].ts + DAY_MS > now) i--;
    if (i < 0 || i - days < 0) return null;
    return { last: bars[i].close, earlier: bars[i - days].close };
}
