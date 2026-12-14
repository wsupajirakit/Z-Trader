/**
 * Why the bot did not trade: a count, per UTC day, mode and instrument, of how every round ended.
 *
 * 7 Dec 2026: the loop ran on the server for a day with "Port $50 · high risk", sent no order, and
 * nothing said why. Every round does end with a reason (outside the window, no break yet, against
 * the 1H trend, the one slot taken, the stop too wide for the budget, an AI veto ...), but it went
 * to one log line and one archive file per round, some five hundred a day. This keeps the count, so
 * that one sentence can answer the question the owner asked: "it ran all day, why no trade?"
 *
 * Pure: no clock, no files. GoldAutomateService feeds it and saves it next to the settings file.
 */
export const ROUND_KINDS = [
    'order',
    'awaiting_approval',
    'no_setup',
    'ai_veto',
    'outside_window',
    'news',
    'market_closed',
    'mode_off',
    'slot_taken',
    'low_confidence',
    'over_budget',
    'daily_stop',
    'cooldown',
    'floor',
    'not_connected',
    'data',
    'order_skipped',
    'rejected',
    'error',
    'other',
] as const;
export type RoundKind = (typeof ROUND_KINDS)[number];

export interface RoundClass {
    kind: RoundKind;
    /** the reason in a few plain words, the same for every round that ended this way */
    label: string;
}

/** rounds that never got as far as looking for a setup, because the mode may not trade at that moment */
const NOT_ELIGIBLE: ReadonlySet<RoundKind> = new Set(['outside_window', 'news', 'market_closed', 'mode_off']);

/** numbers and sides out, so that "close 1.0864 beyond the upper edge" and "... 1.0851 ... lower ..." count as one reason */
function plain(text: string, max = 96): string {
    const t = text
        .split(' — ')[0]
        .replace(/-?\d+(?:[.,:]\d+)*/g, 'N')
        .replace(/\b(upper|lower)\b/g, 'one')
        .replace(/\b(above|below)\b/g, 'beyond')
        .replace(/\b(BUY|SELL)\b/g, 'side')
        .replace(/\s+/g, ' ')
        .trim();
    return t.length > max ? `${t.slice(0, max - 1)}…` : t;
}

/** how a round ended, from the outcome text runMode() gives it */
export function classifyOutcome(outcome: string): RoundClass {
    const o = outcome.trim();
    if (o.startsWith('order sent')) return { kind: 'order', label: 'an order was sent' };
    if (o.startsWith('awaiting-approval'))
        return { kind: 'awaiting_approval', label: 'a trade is waiting for approval' };
    if (o.startsWith('error:')) return { kind: 'error', label: plain(o.slice(6)) };
    if (o.startsWith('rejected:')) return { kind: 'rejected', label: `invalid levels: ${plain(o.slice(9))}` };
    if (o.startsWith('no-trade:')) {
        const why = o.slice(9).trim();
        if (/^AI veto/i.test(why)) return { kind: 'ai_veto', label: 'the AI vetoed the trade the rules proposed' };
        return { kind: 'no_setup', label: plain(why) };
    }
    const why = o.replace(/^skipped:\s*/, '');
    const is = (re: RegExp) => re.test(why);
    if (is(/cTrader not authorized/)) return { kind: 'not_connected', label: 'not signed in to cTrader' };
    if (is(/^outside the (scalp|intraday) window/))
        return { kind: 'outside_window', label: 'outside the trading window of the mode' };
    if (is(/^Friday afternoon/)) return { kind: 'outside_window', label: 'after the Friday cutoff' };
    if (is(/news blackout/i)) return { kind: 'news', label: 'news blackout' };
    if (is(/closed for the weekend|still closed|daily break/)) return { kind: 'market_closed', label: 'market closed' };
    if (is(/does not enable mode/))
        return {
            kind: 'mode_off',
            label: 'the instrument does not trade this mode (its stop is too wide for the smallest lot)',
        };
    if (is(/scalp limit/)) return { kind: 'slot_taken', label: "the day's scalp limit is reached" };
    if (is(/all instruments combined (now )?have/))
        return { kind: 'slot_taken', label: 'every slot of the profile is taken by an open trade or a waiting order' };
    if (is(/has \d+ open exposures|now has \d+ open exposures/))
        return { kind: 'slot_taken', label: 'the instrument already has its open trades or waiting orders' };
    if (is(/account floor|balance cannot be read/))
        return { kind: 'floor', label: 'the balance is below the account floor' };
    if (is(/daily loss .* \(daily stop\)/)) return { kind: 'daily_stop', label: 'the daily loss stop is reached' };
    if (is(/loss cooldown/)) return { kind: 'cooldown', label: 'cooldown after a losing trade' };
    if (is(/could not check|_errors\.txt|Not enough|no data|stale|missing/i))
        return { kind: 'data', label: plain(why) };
    if (is(/^confidence \d+ < \d+/))
        return { kind: 'low_confidence', label: 'confidence below the minimum of the profile' };
    if (is(/exceeds the budget/))
        return { kind: 'over_budget', label: 'the stop is too wide for the risk budget, even at the smallest lot' };
    if (is(/one breakout trade per side per day/))
        return { kind: 'order_skipped', label: 'the break of this side was already traded today' };
    if (is(/one breakout trade per side per session/))
        return { kind: 'order_skipped', label: 'the break of this side was already traded in this session' };
    if (is(/the same setup is already working/))
        return { kind: 'order_skipped', label: 'the same order is already working' };
    if (is(/not chasing/)) return { kind: 'order_skipped', label: 'price had already run past the entry (not chased)' };
    if (is(/of swap over/)) return { kind: 'order_skipped', label: 'the swap of this side costs too much' };
    return { kind: 'other', label: plain(why) };
}

interface Cell {
    /** rounds that ended this way */
    n: number;
    /** per instrument */
    by: Record<string, number>;
    /** the full text of the latest one, and when */
    last: string;
    at: string;
}
/** mode -> "kind|label" -> cell */
type DayTally = Record<string, Record<string, Cell>>;

export interface TallyReason {
    kind: RoundKind;
    label: string;
    count: number;
    instruments: Record<string, number>;
    example: string;
    last_at: string;
}
export interface TallyMode {
    mode: string;
    rounds: number;
    /** rounds in which the mode was allowed to trade (inside its window, market open) */
    eligible: number;
    orders: number;
    /** most frequent first; the rounds that were not eligible come last */
    reasons: TallyReason[];
}
export interface TallySummary {
    /** UTC date */
    day: string;
    rounds: number;
    eligible: number;
    orders: number;
    modes: TallyMode[];
    /** the answer in one or two sentences */
    headline: string;
}

const MODE_ORDER = ['scalp', 'intraday', 'swing', 'position'];
export const utcDay = (at: Date | number): string => new Date(at).toISOString().slice(0, 10);

export class RoundTally {
    private days = new Map<string, DayTally>();

    constructor(private readonly keepDays = 14) {}

    /** count one finished round; returns how it was classified */
    record(at: Date, mode: string, instrument: string, outcome: string): RoundClass {
        const c = classifyOutcome(outcome);
        const day = utcDay(at);
        let d = this.days.get(day);
        if (!d) {
            d = {};
            this.days.set(day, d);
            this.prune();
        }
        const m = (d[mode] ??= {});
        const cell = (m[`${c.kind}|${c.label}`] ??= { n: 0, by: {}, last: '', at: '' });
        cell.n++;
        cell.by[instrument] = (cell.by[instrument] ?? 0) + 1;
        cell.last = outcome.slice(0, 300);
        cell.at = at.toISOString();
        return c;
    }

    private prune() {
        const keep = [...this.days.keys()].sort().slice(-this.keepDays);
        for (const k of [...this.days.keys()]) if (!keep.includes(k)) this.days.delete(k);
    }

    knownDays(): string[] {
        return [...this.days.keys()].sort();
    }

    /** rounds of this mode on this day in which it was allowed to trade */
    eligibleRounds(day: string, mode: string): number {
        return this.summary(day).modes.find((m) => m.mode === mode)?.eligible ?? 0;
    }

    summary(day: string): TallySummary {
        const d = this.days.get(day) ?? {};
        const modes: TallyMode[] = Object.keys(d)
            .sort((a, b) => MODE_ORDER.indexOf(a) - MODE_ORDER.indexOf(b))
            .map((mode) => {
                const reasons: TallyReason[] = Object.entries(d[mode]).map(([key, cell]) => {
                    const cut = key.indexOf('|');
                    return {
                        kind: key.slice(0, cut) as RoundKind,
                        label: key.slice(cut + 1),
                        count: cell.n,
                        instruments: { ...cell.by },
                        example: cell.last,
                        last_at: cell.at,
                    };
                });
                const idle = (r: TallyReason) => (NOT_ELIGIBLE.has(r.kind) ? 1 : 0);
                reasons.sort((a, b) => idle(a) - idle(b) || b.count - a.count);
                const rounds = reasons.reduce((s, r) => s + r.count, 0);
                const off = reasons.filter((r) => NOT_ELIGIBLE.has(r.kind)).reduce((s, r) => s + r.count, 0);
                const orders = reasons.filter((r) => r.kind === 'order').reduce((s, r) => s + r.count, 0);
                return { mode, rounds, eligible: rounds - off, orders, reasons };
            });
        const sum = (f: (m: TallyMode) => number) => modes.reduce((s, m) => s + f(m), 0);
        const out: TallySummary = {
            day,
            rounds: sum((m) => m.rounds),
            eligible: sum((m) => m.eligible),
            orders: sum((m) => m.orders),
            modes,
            headline: '',
        };
        out.headline = headline(out);
        return out;
    }

    toJSON(): Record<string, DayTally> {
        return Object.fromEntries(this.days);
    }

    /** reads what toJSON() wrote; anything that does not look like it is left out */
    static fromJSON(raw: unknown, keepDays = 14): RoundTally {
        const t = new RoundTally(keepDays);
        if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return t;
        for (const [day, modes] of Object.entries(raw as Record<string, unknown>)) {
            if (!/^\d{4}-\d{2}-\d{2}$/.test(day) || !modes || typeof modes !== 'object') continue;
            const d: DayTally = {};
            for (const [mode, cells] of Object.entries(modes as Record<string, unknown>)) {
                if (!cells || typeof cells !== 'object') continue;
                for (const [key, c] of Object.entries(cells as Record<string, Partial<Cell> | null>)) {
                    if (!c || typeof c.n !== 'number' || !(c.n > 0) || !key.includes('|')) continue;
                    (d[mode] ??= {})[key] = {
                        n: c.n,
                        by: c.by && typeof c.by === 'object' ? { ...c.by } : {},
                        last: typeof c.last === 'string' ? c.last : '',
                        at: typeof c.at === 'string' ? c.at : '',
                    };
                }
            }
            if (Object.keys(d).length) t.days.set(day, d);
        }
        t.prune();
        return t;
    }
}

/** the three most frequent reasons of a mode among the rounds in which it could have traded */
export function topReasons(m: TallyMode, n = 3): string {
    const rs = m.reasons.filter((r) => !NOT_ELIGIBLE.has(r.kind) && r.kind !== 'order').slice(0, n);
    return rs.map((r) => `${r.count}× ${r.label}`).join('; ');
}

/** one mode in one line: what it did with the rounds in which it could trade */
export function modeLine(m: TallyMode): string {
    if (!m.rounds) return `${m.mode}: no round`;
    if (!m.eligible) return `${m.mode}: none of its ${m.rounds} rounds fell in a time it may trade`;
    const sent = m.orders ? `${m.orders} order${m.orders === 1 ? '' : 's'} sent` : 'no order';
    const why = topReasons(m);
    return `${m.mode}: ${sent} in ${m.eligible} round${m.eligible === 1 ? '' : 's'} it could trade in${why ? ` (${why})` : ''}`;
}

function headline(s: TallySummary): string {
    if (!s.rounds) return `No round ran on ${s.day} (UTC): the loop was off or the service was down.`;
    const lines = s.modes.map(modeLine).join('. ');
    const lead = s.orders
        ? `${s.orders} order${s.orders === 1 ? '' : 's'} sent on ${s.day} (UTC)`
        : `No order on ${s.day} (UTC)`;
    return `${lead}. ${lines}.`;
}
