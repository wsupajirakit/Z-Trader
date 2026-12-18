/**
 * The name of the file, from the days as they were picked (the viewer's own calendar days) and the
 * instruments: "ztrader-trades_2026-12-01_2026-12-07_EURUSD+XAUUSD". The server names its answer by
 * UTC days, which for a viewer east or west of UTC is the day before or after the one picked.
 */
export function exportName(
  days: { from: string; to: string },
  symbol: string,
): string {
  const span =
    days.from || days.to
      ? `${days.from || 'start'}_${days.to || 'now'}`
      : 'all-days';
  const symbols = symbol
    ? symbol
        .split(',')
        .sort()
        .join('+')
        .replace(/[^A-Za-z0-9+._-]/g, '')
    : 'all-symbols';
  return `ztrader-trades_${span}_${symbols}`;
}
