import type { TradeWhyBrief, TradeWhyReview } from '../../api/types';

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
  day_trend: 'Daily trend the day-trend rule read',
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

/** names of the triggers of a trade review (REVIEW_LIMITS in src/gold/domain/trade-review.ts on the server) */
const TRIGGER_LABEL: Record<string, string> = {
  near_stop: 'Close to its stop',
  weekend: 'Friday, before the weekend close',
  day_end: 'End of the New York day',
  near_target: 'Close to its target',
  gave_back: 'Gave back half of its best open profit',
  profit_1r: 'First time at +1R',
  stalled: 'No progress since the fill',
  opposite_signal: 'The rule proposed the other side',
  out_of_reach: 'The price left the order out of reach',
  target_first: 'The market reached the target before the order filled',
  about_to_fill: 'About to fill, long after the setup was found',
  session_change: 'The session changed while the order waited',
};

export const triggerLabel = (key: string | null | undefined) =>
  key ? (TRIGGER_LABEL[key] ?? plain(key)) : null;

const r = (v: number | null) =>
  v == null ? null : `${v >= 0 ? '+' : ''}${v.toFixed(2)}R`;

/** "-0.83R (best so far +0.12R)" */
export function reviewResult(v: TradeWhyReview): string | null {
  const now = r(v.open_r);
  if (!now) return null;
  const best = r(v.best_r);
  return best ? `${now} (best so far ${best})` : now;
}

/** what was done with the AI's answer, in words */
export function reviewOutcome(v: TradeWhyReview): string {
  if (v.action === 'HOLD' || v.action === 'KEEP')
    return v.note ? `Nothing was changed: ${v.note}` : 'Nothing was changed';
  if (v.applied)
    return v.action === 'CLOSE'
      ? 'Done: the bot closed the position at market'
      : v.action === 'CANCEL'
        ? 'Done: the bot cancelled the waiting order'
        : 'Done: the bot moved the stop';
  if (v.mode === 'advise')
    return 'Nothing was changed: trade review was set to "advise", which only records the answer';
  return `Not done: ${v.note ?? 'the reason was not stored'}`;
}

/**
 * Why a waiting order was cancelled before it filled, for the trade list. The bot writes the reason
 * as a sentence; a cancel by a trade review starts with "a trade review cancelled ..." and is told
 * apart by that: `review` true, and the text is what the review said (for an order out of reach:
 * how far the price was, in stop distances, with the measured record).
 */
export function cancelBrief(reason: string | null | undefined): {
  review: boolean;
  text: string;
} {
  const text = (reason ?? '').trim();
  if (!text) return { review: false, text: 'The reason was not stored' };
  // "a trade review cancelled it (out_of_reach): <what the review said>"
  const asked = /^a trade review cancelled it \(([a-z_]+)\): ([\s\S]+)$/.exec(
    text,
  );
  if (asked) return { review: true, text: asked[2] ?? text };
  // "a trade review cancelled this setup (<what the review said>)": the same setup, sent again by a round that was already running
  const again = /^a trade review cancelled this setup \(([\s\S]+)\)$/.exec(
    text,
  );
  if (again) return { review: true, text: again[1] ?? text };
  return { review: false, text: text.charAt(0).toUpperCase() + text.slice(1) };
}

/** the status hint of a trade a review closed: the trigger in words and the AI's reason */
export function reviewHint(w: TradeWhyBrief | null | undefined): string | null {
  const v = w?.review;
  if (!v || (!v.why && !v.reason)) return null;
  return [
    v.why ? `asked because ${v.why}` : null,
    v.reason
      ? `AI${v.confidence == null ? '' : ` ${String(v.confidence)}/10`}: ${v.reason}`
      : null,
  ]
    .filter((x): x is string => !!x)
    .join('; ');
}
