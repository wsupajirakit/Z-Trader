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

/** a hold time in minutes: "45m", "3h 05m", "2d 4h"; null = not known */
export function holdText(min: number | null): string {
  if (min == null) return '—';
  if (min < 60) return `${min}m`;
  const h = Math.floor(min / 60);
  if (h < 24) return `${h}h ${String(min % 60).padStart(2, '0')}m`;
  return `${Math.floor(h / 24)}d ${h % 24}h`;
}
