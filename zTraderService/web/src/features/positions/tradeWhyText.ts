import type { TradeWhyBrief } from '../../api/types';

/** names of what a guard read in the round (RoundTrace.guards on the server) */
const GUARD_LABEL: Record<string, string> = {
  open_positions: 'Open trades on the instrument',
  open_positions_total: 'Open trades on all instruments',
  daily_pnl_usd: 'Result of the day (USD)',
  balance_usd: 'Account balance (USD)',
  last_loss_close_utc: 'Last losing close (UTC)',
  size_cap: 'Size cap for missing data',
  ai_mode_this_round: 'AI mode in that round',
  intraday_session: 'Intraday session of the round',
};

/** names of the risk settings stored with the order (ConfigSnapshot.risk on the server) */
const SETTING_LABEL: Record<string, string> = {
  sizing: 'Sizing',
  risk_usd_per_trade: 'Risk per trade (USD)',
  base_lot: 'Base lot',
  daily_max_loss_usd: 'Daily stop (USD, 0 = off)',
  max_open_positions: 'Open trades / instrument (0 = no cap)',
  max_open_positions_total: 'Open trades total (0 = no cap)',
  min_confidence: 'Min confidence',
  loss_cooldown_bars: 'Loss cooldown (bars)',
  scalp_max_per_day: 'Scalps / day',
  max_lot: 'Max lot',
  risk_tolerance: 'Risk tolerance (x the amount)',
  swap_max_cost_r: 'Swap limit (R)',
  min_balance_usd: 'Account floor (USD, 0 = none)',
};

const plain = (key: string) => key.replace(/_/g, ' ');
export const guardLabel = (key: string) => GUARD_LABEL[key] ?? plain(key);
export const settingLabel = (key: string) => SETTING_LABEL[key] ?? plain(key);

/** a stored value as text; nothing stored → null, so its line is left out */
export function show(v: unknown): string | null {
  if (v === null || v === undefined || v === '') return null;
  if (typeof v === 'string') return v;
  if (typeof v === 'number' || typeof v === 'boolean') return String(v);
  return JSON.stringify(v);
}

/** the reason in one line for the trade list: "7/8 · intraday #2 · New York open · AI CONFIRM · reason" */
export function whyLine(w: TradeWhyBrief | null | undefined): string | null {
  if (!w) return null;
  const parts = [
    w.confidence == null ? null : `${w.confidence}/8`,
    w.playbook,
    w.session ?? null,
    w.ai_verdict ? `AI ${w.ai_verdict}` : null,
    w.reason,
  ].filter((p): p is string => !!p);
  return parts.length ? parts.join(' · ') : null;
}
