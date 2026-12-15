import type { TradeAgg, TradeRow } from '../../api/types';

/** the sums of a set of rows, worked out here so that any selection can be shown */
export function sumRows(xs: TradeRow[]): TradeAgg {
  const wins = xs.filter((t) => t.net_usd > 0).length;
  return {
    trades: xs.length,
    wins,
    losses: xs.filter((t) => t.net_usd < 0).length,
    winrate: xs.length ? Math.round((wins / xs.length) * 100) : 0,
    net_usd: Math.round(xs.reduce((s, t) => s + t.net_usd, 0) * 100) / 100,
  };
}

/** "58m", "12h 58m", "3d 4h" */
export function holdText(min: number | null): string {
  if (min == null) return '—';
  if (min < 60) return `${String(min)}m`;
  const h = Math.floor(min / 60);
  if (h < 48) return `${String(h)}h ${String(min % 60)}m`;
  return `${String(Math.floor(h / 24))}d ${String(h % 24)}h`;
}
