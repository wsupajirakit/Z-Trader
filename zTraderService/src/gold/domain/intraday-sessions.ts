/**
 * The hours intraday trades in. A session is a range and the hours in which the first close outside
 * that range may be entered (intraday #2). "London open" is the rule as it has always traded: the
 * Asian range, entries 02:30–07:00 New York. The other sessions give the rest of the day the same
 * setup, each on the range of the six hours before it. The owner picks any number of them
 * (setting GOLD_INTRADAY_SESSIONS, rule `intraday_sessions` of a risk profile); London open alone
 * is the default.
 *
 * What each session made over nine years, and why London open keeps its hours where two sessions
 * overlap: docs/strategy-research.md, addenda P and Q.
 */
import type { SessionSpec } from './instruments';
import { etParts } from './market-hours';

/** a range a break is measured against: the `hours` up to minute `endMin` of the UTC or New York day */
export interface RangeSpec {
    clock: 'utc' | 'ny';
    endMin: number;
    hours: number;
}

/** the Asian session: 23:00 UTC of the day before to 07:00 UTC */
export const ASIAN_RANGE: RangeSpec = { clock: 'utc', endMin: 7 * 60, hours: 8 };

/** a range is used from ten minutes after its last bar: the feed needs that long to deliver it */
const RANGE_SETTLE_MIN = 10;
const MINUTE = 60_000;
const DAY_MIN = 24 * 60;

/**
 * The range that serves `now`: the one that ended earlier in the same day of its clock. Null
 * before it is complete. On the New York clock the end is found from the wall time of `now`, so
 * daylight saving moves it with the session it belongs to.
 */
export function rangeWindow(now: number, spec: RangeSpec): { start: number; end: number } | null {
    let nowMin: number;
    let end: number;
    if (spec.clock === 'ny') {
        nowMin = etParts(new Date(now)).min;
        end = Math.floor(now / MINUTE) * MINUTE - (nowMin - spec.endMin) * MINUTE;
    } else {
        const d = new Date(now);
        nowMin = d.getUTCHours() * 60 + d.getUTCMinutes();
        end = Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate()) + spec.endMin * MINUTE;
    }
    if (nowMin < spec.endMin + RANGE_SETTLE_MIN) return null;
    return { start: end - spec.hours * 3_600_000, end };
}

/** in the order of a trading day, which starts with the New York close (17:00) */
export const INTRADAY_SESSION_KEYS = [
    'asia-open',
    'asia-midday',
    'pre-london',
    'london',
    'london-midday',
    'new-york-open',
    'new-york-afternoon',
    'new-york-close',
] as const;
export type IntradaySessionKey = (typeof INTRADAY_SESSION_KEYS)[number];

export interface IntradaySession {
    key: IntradaySessionKey;
    name: string;
    /** the range whose break is traded */
    range: RangeSpec;
    /** how a reason names that range: "Asian range", "12:00–18:00 New York range" */
    rangeName: string;
    /** entries, minutes of the New York day [from, to); London open takes the instrument's own window */
    window: [number, number];
    /**
     * What the session made alone in the full replay of 2018-2024 on the four instruments together,
     * after costs: fills a week and the mean result of a fill in R (docs/strategy-research.md,
     * addendum P). None of them is an edge; the figures say what a session's extra trades cost.
     */
    measured: { fillsPerWeek: number; meanR: number };
}

const hhmm = (m: number) => `${String(Math.floor(m / 60) % 24).padStart(2, '0')}:${String(m % 60).padStart(2, '0')}`;

/** a session of the day map: the six hours before `anchor` are the range, entries follow until `until` */
function block(
    key: IntradaySessionKey,
    name: string,
    anchorHour: number,
    until: number,
    fillsPerWeek: number,
    meanR: number,
): IntradaySession {
    const endMin = (anchorHour % 24) * 60;
    return {
        key,
        name,
        range: { clock: 'ny', endMin, hours: 6 },
        rangeName: `${hhmm((endMin + DAY_MIN - 360) % DAY_MIN)}–${hhmm(endMin)} New York range`,
        window: [endMin + RANGE_SETTLE_MIN, until],
        measured: { fillsPerWeek, meanR },
    };
}

/** London open: the session every instrument has always traded; its hours are the instrument's (SessionSpec.intradayWindow) */
export const LONDON: IntradaySessionKey = 'london';

export const INTRADAY_SESSIONS: Readonly<Record<IntradaySessionKey, IntradaySession>> = {
    'asia-open': block('asia-open', 'Asia open', 18, 21 * 60, 3.7, -0.06),
    'asia-midday': block('asia-midday', 'Asia midday', 21, 24 * 60, 5.9, -0.058),
    'pre-london': block('pre-london', 'Pre-London', 0, 3 * 60, 6.2, -0.022),
    london: {
        key: 'london',
        name: 'London open',
        range: ASIAN_RANGE,
        rangeName: 'Asian range',
        window: [150, 7 * 60],
        measured: { fillsPerWeek: 9.2, meanR: -0.008 },
    },
    'london-midday': block('london-midday', 'London midday', 6, 9 * 60, 4.5, -0.072),
    'new-york-open': block('new-york-open', 'New York open', 9, 12 * 60, 8.2, -0.002),
    'new-york-afternoon': block('new-york-afternoon', 'New York afternoon', 12, 15 * 60, 3.6, -0.073),
    // ends before the rollover at 17:00 New York, where the spread is several pips wide
    'new-york-close': block('new-york-close', 'New York close', 15, 16 * 60 + 50, 1.7, -0.067),
};

export const DEFAULT_INTRADAY_SESSIONS: readonly IntradaySessionKey[] = [LONDON];

export const isIntradaySessionKey = (k: string): k is IntradaySessionKey =>
    (INTRADAY_SESSION_KEYS as readonly string[]).includes(k);

/** "london,new-york-open" or a list → the sessions in day order, each once; null when a name is unknown or none is given */
export function parseIntradaySessions(raw: unknown): IntradaySessionKey[] | null {
    const parts: unknown[] = Array.isArray(raw) ? raw : typeof raw === 'string' ? raw.split(',') : [];
    // anything that is not text is not a session name
    const given = parts.map((x) => (typeof x === 'string' ? x.trim().toLowerCase() : '?')).filter((x) => x !== '');
    if (!given.length || !given.every(isIntradaySessionKey)) return null;
    return INTRADAY_SESSION_KEYS.filter((k) => given.includes(k));
}

/** the entry hours of a session on an instrument */
export function sessionWindow(key: IntradaySessionKey, s: SessionSpec): [number, number] {
    return key === LONDON ? s.intradayWindow : INTRADAY_SESSIONS[key].window;
}

/**
 * Who trades a minute that two selected sessions both cover:
 * - classic: London open keeps its hours; of two others, the one that opened first (the default)
 * - first:   the session that opened first keeps the minute until its hours end
 * - last:    the session that opened last takes over
 * - both:    every open session is looked at, the one that opened first before the other
 */
export const OVERLAP_RULES = ['classic', 'first', 'last', 'both'] as const;
export type OverlapRule = (typeof OVERLAP_RULES)[number];
export const OVERLAP_RULE: OverlapRule = 'classic';

/** the selected sessions whose hours hold New York minute `min`, the one that trades it first */
export function sessionsAt(
    selected: readonly IntradaySessionKey[],
    s: SessionSpec,
    min: number,
    rule: OverlapRule = OVERLAP_RULE,
): IntradaySession[] {
    const open = selected
        .map((k) => ({ k, w: sessionWindow(k, s) }))
        .filter(({ w }) => min >= w[0] && min < w[1])
        .sort((a, b) => a.w[0] - b.w[0]);
    if (rule === 'last') open.reverse();
    if (rule === 'classic') open.sort((a, b) => Number(b.k === LONDON) - Number(a.k === LONDON));
    return (rule === 'both' ? open : open.slice(0, 1)).map(({ k }) => INTRADAY_SESSIONS[k]);
}

/** the session that trades New York minute `min`, or null outside every selected session */
export function sessionAt(
    selected: readonly IntradaySessionKey[],
    s: SessionSpec,
    min: number,
    rule: OverlapRule = OVERLAP_RULE,
): IntradaySession | null {
    return sessionsAt(selected, s, min, rule)[0] ?? null;
}

export interface SessionSlice {
    key: IntradaySessionKey;
    from: number;
    to: number;
}

/** the day cut into the stretches each selected session trades, in clock order (overlaps already settled) */
export function sessionSlices(
    selected: readonly IntradaySessionKey[],
    s: SessionSpec,
    rule: OverlapRule = OVERLAP_RULE,
): SessionSlice[] {
    const out: SessionSlice[] = [];
    for (let m = 0; m < DAY_MIN; m++) {
        const key = sessionAt(selected, s, m, rule)?.key;
        const last = out[out.length - 1];
        if (!key) continue;
        if (last?.key === key && last.to === m) last.to = m + 1;
        else out.push({ key, from: m, to: m + 1 });
    }
    return out;
}

/** every minute some selected session trades, as merged windows in clock order */
export function intradayWindows(selected: readonly IntradaySessionKey[], s: SessionSpec): Array<[number, number]> {
    const out: Array<[number, number]> = [];
    for (const w of selected.map((k) => sessionWindow(k, s)).sort((a, b) => a[0] - b[0])) {
        const last = out[out.length - 1];
        if (last && w[0] <= last[1]) last[1] = Math.max(last[1], w[1]);
        else out.push([w[0], w[1]]);
    }
    return out;
}

/** the instrument's session rules with the intraday hours of the selected sessions */
export function withIntradaySessions(s: SessionSpec, selected: readonly IntradaySessionKey[]): SessionSpec {
    return { ...s, intradayWindows: intradayWindows(selected, s) };
}

/**
 * What "the first break per side" is counted in: one range. For London open that is the UTC day,
 * as it has always been written; another session's range may lie across two UTC days, so it is
 * named by the session and the minute the range ended.
 */
export function breakPeriod(session: IntradaySession, now: number): string {
    const utcDay = new Date(now).toISOString().slice(0, 10);
    if (session.key === LONDON) return utcDay;
    const w = rangeWindow(now, session.range);
    return w ? `${session.key}@${new Date(w.end).toISOString().slice(0, 16)}Z` : `${session.key}@${utcDay}`;
}

/**
 * A stored session key in words, for the trade record and the log: its name, the range it breaks
 * and its entry hours (New York). Unknown or missing key: null.
 */
export function describeSession(key: unknown): { key: string; name: string; range: string; entries: string } | null {
    if (typeof key !== 'string' || !isIntradaySessionKey(key)) return null;
    const s = INTRADAY_SESSIONS[key];
    return {
        key: s.key,
        name: s.name,
        range: s.rangeName,
        entries: `${hhmm(s.window[0])}–${hhmm(s.window[1])} New York`,
    };
}
