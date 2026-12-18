import type { DayRange } from '../../lib/dayRange';

const MONTHS = [
  'Jan',
  'Feb',
  'Mar',
  'Apr',
  'May',
  'Jun',
  'Jul',
  'Aug',
  'Sep',
  'Oct',
  'Nov',
  'Dec',
];

/** "2026-12-01" as "1 Dec 2026" */
const dayText = (d: string) => {
  const [y, m, day] = d.split('-').map(Number);
  return y && m && day ? `${day} ${MONTHS[m - 1] ?? ''} ${y}` : d;
};

/**
 * A symbol as it is shown. A position of an instrument the bot has no profile for is booked under
 * the broker's id ("#3") until the service has asked the broker for its name: such a row reads
 * "Unnamed #3" rather than a bare number.
 */
export const symbolLabel = (symbol: string): string =>
  /^#\d+$/.test(symbol) ? `Unnamed ${symbol}` : symbol;

/** said on hover of an unnamed symbol */
export const UNNAMED_HINT =
  "A position of an instrument the bot has no profile for (opened by hand or by another program on this account). The ledger booked it under the broker's id; it gets the broker's own name the next time the service has signed in.";

/** what the totals are of, in words: the opening days and the instruments picked */
export function scopeText(days: DayRange, picked: readonly string[]): string {
  const when =
    days.from && days.to
      ? days.from === days.to
        ? `Opened ${dayText(days.from)}`
        : `Opened ${dayText(days.from)} – ${dayText(days.to)}`
      : days.from
        ? `Opened from ${dayText(days.from)}`
        : days.to
          ? `Opened up to ${dayText(days.to)}`
          : 'All days';
  return `${when} · ${picked.length ? picked.map(symbolLabel).join(', ') : 'every instrument'}`;
}

/**
 * The luck check in words. `tone`: good = unlikely to be luck alone, wait = a profit that luck
 * explains as well (or too few days to ask), none = no profit to explain.
 */
export function luckText(
  luck: {
    days: number;
    t: number | null;
    p: number | null;
    days_needed: number | null;
  },
  closed: number,
): { tone: 'good' | 'wait' | 'none'; text: string } | null {
  if (!closed) return null;
  const span = `${closed} trade${closed === 1 ? '' : 's'} on ${luck.days} day${luck.days === 1 ? '' : 's'}`;
  if (luck.t == null || luck.p == null)
    return luck.days < 2
      ? {
          tone: 'wait',
          text: `Too soon to tell: ${span}. One day is one result, however many trades it holds.`,
        }
      : null;
  if (luck.t <= 0)
    return {
      tone: 'none',
      text: `The average day of these ${luck.days} is not above zero: there is no profit to explain.`,
    };
  const pct =
    luck.p < 0.001
      ? 'less than 0.1%'
      : `${luck.p < 0.1 ? (luck.p * 100).toFixed(1) : Math.round(luck.p * 100)}%`;
  const often =
    luck.p >= 0.001 ? ` (about 1 time in ${Math.round(1 / luck.p)})` : '';
  if (luck.p < 0.05)
    return {
      tone: 'good',
      text: `Unlikely to be luck alone: trading with no edge shows days this good over ${luck.days} days ${pct} of the time${often}. It is one filter among many, though: the more filters are tried, the more often one of them looks this good.`,
    };
  const more =
    luck.days_needed != null && luck.days_needed > luck.days
      ? ` At this average and spread it would take about ${luck.days_needed.toLocaleString('en-US')} trading days to tell.`
      : '';
  return {
    tone: 'wait',
    text: `Not told apart from luck: ${span}, and trading with no edge shows days this good over ${luck.days} days ${pct} of the time${often}.${more}`,
  };
}

/** said when most of the trades are the same bet on the dollar; null when they are not, or too few */
export function oneBetText(
  bet:
    | { side: 'long USD' | 'short USD'; trades: number; share: number }
    | null
    | undefined,
  closed: number,
): string | null {
  if (!bet || closed < 4 || bet.share < 80) return null;
  const all = bet.trades === closed;
  return `${all ? `All ${closed}` : `${bet.trades} of the ${closed}`} trades are the same bet: ${bet.side === 'long USD' ? 'for' : 'against'} the dollar. They win and lose together, so they count as far fewer results than their number.`;
}

/** a hold time in minutes: "45m", "3h 05m", "2d 4h"; null = not known */
export function holdText(min: number | null): string {
  if (min == null) return '—';
  if (min < 60) return `${min}m`;
  const h = Math.floor(min / 60);
  if (h < 24) return `${h}h ${String(min % 60).padStart(2, '0')}m`;
  return `${Math.floor(h / 24)}d ${h % 24}h`;
}
