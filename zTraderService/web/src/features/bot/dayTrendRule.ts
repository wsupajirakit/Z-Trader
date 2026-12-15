/**
 * The day-trend setting as the server writes it: "off", or instruments with a lookback in days
 * ("XAUUSD=60,EURUSD=90"). An instrument that is not named trades both sides.
 */
export type DayTrendRule = Record<string, number>;

export function parseDayTrend(text: string | undefined | null): DayTrendRule {
  const out: DayTrendRule = {};
  for (const part of (text ?? '').split(',')) {
    const [, key, days] = /^\s*([A-Za-z0-9]+)\s*=\s*(\d+)\s*$/.exec(part) ?? [];
    if (key && days) out[key.toUpperCase()] = Number(days);
  }
  return out;
}

export function formatDayTrend(rule: DayTrendRule): string {
  const parts = Object.entries(rule)
    .filter(([, days]) => days > 0)
    .map(([key, days]) => `${key}=${String(days)}`);
  return parts.length ? parts.join(',') : 'off';
}

/** "XAUUSD 60 days, EURUSD 90 days", or null when no instrument has the rule on */
export function dayTrendText(text: string | undefined | null): string | null {
  const parts = Object.entries(parseDayTrend(text)).map(
    ([key, days]) => `${key} ${String(days)} days`,
  );
  return parts.length ? parts.join(', ') : null;
}

/** the lookbacks offered; every one of them was replayed on gold (2018-2024) */
export const DAY_TREND_CHOICES = [40, 60, 90, 120] as const;

/**
 * What 60 days did against the rule without it, in R, full replay of both intraday sessions:
 * training 2018-2022, validation 2023-2024, and for gold the one run on 2025-2026.
 */
export const DAY_TREND_MEASURED: Record<string, string> = {
  XAUUSD: '+70.9R 2018–2022 · +18.4R 2023–2024 · −3.3R 2025–2026',
  EURUSD: '+50.0R 2018–2022 · +3.7R 2023–2024',
  GBPUSD: '+34.7R 2018–2022 · +23.8R 2023–2024',
  USDJPY: '+12.2R 2018–2022 · −14.4R 2023–2024',
};
