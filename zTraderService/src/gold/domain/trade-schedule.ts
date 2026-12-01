/**
 * Trade windows for the dashboard: per instrument and mode, may the loop open a trade now, until
 * when, when next, and a strip of 5-minute slots for the next 24 hours.
 *
 * Built only from marketStatus() and sessionBlockInfo()/sessionGate() — the checks the loop runs on
 * every tick (market open → session gate → run the mode) — so the header badge cannot disagree with
 * what the bot actually does.
 */
import type { GoldMode } from '../data/gold-data.service';
import type { InstrumentProfile } from './instruments';
import { etParts, marketStatus } from './market-hours';
import { sessionBlockInfo, sessionGate } from './session-gate';

const MINUTE = 60_000;
const DAY_MIN = 24 * 60;

/** window = scalp/intraday session windows · any = swing, every bar while the market is open · daily = position, one run a day */
export type ModeKind = 'window' | 'any' | 'daily';

export interface ModeNow {
    mode: GoldMode;
    kind: ModeKind;
    /** bar length the loop runs this mode on, in minutes (position: 1440, launched at its UTC run hours) */
    bar_min: number;
    /** the market is open and the session lets this mode open a new trade right now */
    open: boolean;
    /** why not (null when open) */
    reason: string | null;
    /** ISO — end of the current open stretch (open only) */
    until: string | null;
    /** ISO — first minute a new trade is allowed again (closed only); null = not within 4 days */
    next: string | null;
    /** position only: UTC hours of the daily run and the next run that falls while the market is open */
    run_utc_hours?: number[];
    next_run?: string | null;
}

/**
 * One character per slot, sampled at the start of the slot.
 * market: O open · B daily break · W weekend.
 * mode:   T may trade · N news blackout · F Friday cutoff · X outside the mode's window · C market closed.
 */
export interface Strip {
    market: string;
    modes: Partial<Record<GoldMode, string>>;
}

export const modeKind = (m: GoldMode): ModeKind =>
    m === 'scalp' || m === 'intraday' ? 'window' : m === 'position' ? 'daily' : 'any';

const floorMin = (ms: number) => Math.floor(ms / MINUTE) * MINUTE;

/** end of the open stretch that contains `now`: the next session block or the next market close, whichever comes first */
export function openUntil(mode: GoldMode, p: InstrumentProfile, now: Date): Date {
    const mkt = marketStatus(now, p.hours);
    const start = floorMin(now.getTime());
    const close = start + (mkt.minutes_to_close ?? 0) * MINUTE;
    if (modeKind(mode) !== 'window') return new Date(close); // swing/position are never session-gated
    let { min, dow } = etParts(now);
    for (let t = start + MINUTE; t < close; t += MINUTE) {
        if (++min === DAY_MIN) {
            min = 0;
            dow = (dow + 1) % 7;
        }
        if (sessionBlockInfo(mode, p.session, min, dow)) return new Date(t);
    }
    return new Date(close);
}

/** first minute the market is open and the session allows this mode; null = not within 4 days of the next open */
export function nextAllowed(mode: GoldMode, p: InstrumentProfile, now: Date): Date | null {
    const mkt = marketStatus(now, p.hours);
    if (mkt.open) return sessionGate(mode, p.session, p.hours, now)?.resumesAt ?? new Date(floorMin(now.getTime()));
    if (!mkt.next_open_utc) return null;
    const opens = new Date(floorMin(Date.parse(mkt.next_open_utc)));
    const gate = sessionGate(mode, p.session, p.hours, opens);
    return gate ? gate.resumesAt : opens;
}

/**
 * Next launch of the daily position run, as the loop does it (isPositionDue): the first tick from
 * minute 10 of a listed UTC hour while the market is open; if the market opens later in that hour,
 * at the open. Hours whose whole run window falls while the market is shut are skipped.
 */
export function nextDailyRun(hoursUtc: readonly number[], p: InstrumentProfile, now: Date): Date | null {
    const hours = [...new Set(hoursUtc)].filter((h) => Number.isInteger(h) && h >= 0 && h < 24).sort((a, b) => a - b);
    const day0 = Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate());
    for (let d = 0; d <= 8; d++) {
        for (const h of hours) {
            const from = day0 + (d * DAY_MIN + h * 60 + 10) * MINUTE;
            const hourEnd = day0 + (d * DAY_MIN + (h + 1) * 60) * MINUTE;
            if (from <= now.getTime()) continue;
            const mkt = marketStatus(new Date(from), p.hours);
            if (mkt.open) return new Date(from);
            const opens = mkt.next_open_utc ? floorMin(Date.parse(mkt.next_open_utc)) : null;
            if (opens != null && opens < hourEnd) return new Date(opens);
        }
    }
    return null;
}

/** may this mode open a trade now, and until / from when */
export function modeNow(
    mode: GoldMode,
    p: InstrumentProfile,
    now: Date,
    barMin: number,
    runHoursUtc: readonly number[],
): ModeNow {
    const kind = modeKind(mode);
    const mkt = marketStatus(now, p.hours);
    const { min, dow } = etParts(now);
    const block = mkt.open ? sessionBlockInfo(mode, p.session, min, dow) : null;
    const open = mkt.open && !block;
    const out: ModeNow = {
        mode,
        kind,
        bar_min: barMin,
        open,
        reason: open ? null : (block?.reason ?? mkt.reason),
        until: open ? openUntil(mode, p, now).toISOString() : null,
        next: open ? null : (nextAllowed(mode, p, now)?.toISOString() ?? null),
    };
    if (kind === 'daily') {
        out.run_utc_hours = [...runHoursUtc];
        out.next_run = nextDailyRun(runHoursUtc, p, now)?.toISOString() ?? null;
    }
    return out;
}

/** market and per-mode state for `slots` slots of `stepMin` minutes starting at `from` */
export function strips(
    p: InstrumentProfile,
    modes: readonly GoldMode[],
    from: Date,
    slots: number,
    stepMin: number,
): Strip {
    let market = '';
    const rows: Partial<Record<GoldMode, string>> = {};
    for (const m of modes) rows[m] = '';
    for (let i = 0; i < slots; i++) {
        const t = new Date(from.getTime() + i * stepMin * MINUTE);
        const mkt = marketStatus(t, p.hours);
        market += mkt.open ? 'O' : mkt.phase === 'daily_break' ? 'B' : 'W';
        const { min, dow } = etParts(t);
        for (const m of modes) {
            if (!mkt.open) {
                rows[m] += 'C';
                continue;
            }
            const b = sessionBlockInfo(m, p.session, min, dow);
            rows[m] += !b ? 'T' : b.kind === 'news' ? 'N' : b.kind === 'friday' ? 'F' : 'X';
        }
    }
    return { market, modes: rows };
}
