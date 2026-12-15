/** two days as the date inputs give them (`YYYY-MM-DD`); '' = that side is open */
export interface DayRange {
  from: string;
  to: string;
}
export const NO_RANGE: DayRange = { from: '', to: '' };

/** midnight, local time, `add` days after the day */
function localMidnight(day: string, add = 0): number | undefined {
  const [y, m, d] = day.split('-').map(Number);
  if (!y || !m || !d) return undefined;
  return new Date(y, m - 1, d + add).getTime();
}

/** the days as times (ms) of the viewer's clock: from the start of the first day to the end of the last */
export function localDayRange(r: DayRange): { from?: number; to?: number } {
  return { from: localMidnight(r.from), to: localMidnight(r.to, 1) };
}

/** is the day (`YYYY-MM-DD`, or a timestamp that starts with one) inside the range? Both ends count. */
export function inDayRange(day: string, r: DayRange): boolean {
  const d = day.slice(0, 10);
  return (!r.from || d >= r.from) && (!r.to || d <= r.to);
}
