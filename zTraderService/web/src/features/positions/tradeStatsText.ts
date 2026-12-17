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
  return `${when} · ${picked.length ? picked.join(', ') : 'every instrument'}`;
}

/** a hold time in minutes: "45m", "3h 05m", "2d 4h"; null = not known */
export function holdText(min: number | null): string {
  if (min == null) return '—';
  if (min < 60) return `${min}m`;
  const h = Math.floor(min / 60);
  if (h < 24) return `${h}h ${String(min % 60).padStart(2, '0')}m`;
  return `${Math.floor(h / 24)}d ${h % 24}h`;
}
