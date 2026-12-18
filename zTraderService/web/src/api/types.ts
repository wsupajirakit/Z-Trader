/**
 * Response and request shapes of the backend, taken from docs/api.md (auth, users, audit)
 * and from the handlers behind /api/dashboard/* (src/dashboard/dashboard.controller.ts and
 * the gold services it calls). Instrument keys are typed as `string`: the server builds those
 * maps from its own instrument table, and the UI must not break when one is added.
 */

import type { AppBuild } from '../lib/appVersion';

// ───────────────────────────── auth / users / audit ─────────────────────────────

/** `demo` passes every role check, but the server simulates every write it makes (no orders, no AI calls). */
export type Role = 'admin' | 'operator' | 'viewer' | 'demo';

export interface User {
  id: string;
  /** 3–32 chars, [a-z0-9._-], lower-cased. The login identifier. */
  username: string;
  name: string;
  role: Role;
  disabled: boolean;
  /** True after create/reset: the UI must force the change-password screen. */
  mustChangePassword: boolean;
  lastLoginAt: string | null;
  createdAt: string;
}

/** `POST /api/auth/login` and `GET /api/auth/me`. */
export interface AuthPayload {
  user: User;
  csrfToken: string;
}

export interface LoginRequest {
  username: string;
  password: string;
}

export interface ChangePasswordRequest {
  currentPassword: string;
  newPassword: string;
}

export interface SessionInfo {
  id: string;
  createdAt: string;
  lastSeenAt: string;
  expiresAt: string;
  ip: string;
  userAgent: string;
  current: boolean;
}

export interface CreateUserRequest {
  username: string;
  name: string;
  role: Role;
  password: string;
}

export interface UpdateUserRequest {
  name?: string;
  role?: Role;
  disabled?: boolean;
}

export interface AuditEvent {
  id: string;
  at: string;
  actor: { id: string; username: string } | null;
  /** e.g. auth.login, auth.login_failed, user.create, trade.confirm, settings.update */
  action: string;
  target: string | null;
  ip: string;
  success: boolean;
  detail: Record<string, unknown> | null;
}

export interface AuditPage {
  items: AuditEvent[];
  nextBefore: string | null;
}

// ───────────────────────────── dashboard: instruments ─────────────────────────────

export type GoldMode = 'scalp' | 'intraday' | 'swing' | 'position';
export type InstrumentKind = 'metal' | 'fx';

/** `status.instrument` / `settings.instrument` — the instrument the dashboard is looking at. */
export interface InstrumentInfo {
  key: string;
  name_th: string;
  emoji: string;
  kind: InstrumentKind;
  digits: number;
  pip: number;
  units_per_lot: number;
  quote_ccy: 'USD' | 'JPY';
  symbol_id: number | null;
}

/** One row of `GET /api/dashboard/instruments`. */
export interface InstrumentListItem extends InstrumentInfo {
  daily_range_th: string;
  active: boolean;
}

export interface InstrumentsResponse {
  active: string;
  list: InstrumentListItem[];
}

// ───────────────────────────── dashboard: status ─────────────────────────────

export interface MarketStatus {
  open: boolean;
  /** Thai sentence describing the state. */
  reason: string;
  phase: 'open' | 'daily_break' | 'weekend';
  et_time: string;
  next_open_utc: string | null;
  minutes_to_open: number | null;
  minutes_to_close: number | null;
}

export interface TickPrice {
  bid: number;
  ask: number;
  age_sec: number;
}

export type GoldOrderType =
  'BUY_LIMIT' | 'BUY_STOP' | 'SELL_LIMIT' | 'SELL_STOP' | 'NO_TRADE';
export type GoldSize = 'quarter' | 'half' | 'full';

export interface GoldAiAssist {
  verdict?: 'CONFIRM' | 'ADJUST' | 'VETO';
  /** lead / AI-only proposals */
  action?: 'TRADE' | 'NO_TRADE';
  playbook_ref?: string;
  entry: number | null;
  sl: number | null;
  tp1: number | null;
  tp2: number | null;
  size: GoldSize;
  confidence: number;
  key_levels: string;
  reason?: string;
  risk_note?: string;
  news_risk?: string;
  invalidation?: string;
  /** names used by servers before the English rename */
  reason_th?: string;
  risk_note_th?: string;
  news_risk_th?: string;
  invalidation_th?: string;
}

export interface GoldDecision {
  order_type: GoldOrderType;
  entry: number | null;
  sl: number | null;
  tp1: number | null;
  tp2: number | null;
  rr_tp1: number | null;
  confidence: number;
  size: GoldSize;
  valid_until_utc: string | null;
  invalidation: string;
  playbook_ref: string;
  reason: string;
  analysis_summary?: string;
  /** older servers */
  analysis_summary_th?: string;
  ai_assist?: GoldAiAssist;
  near_miss?: boolean;
  near_miss_rule?: string;
}

export interface ModeState {
  lastRunAt: string | null;
  lastBarBucket: number;
  lastDecision: GoldDecision | null;
  lastAssist?: GoldAiAssist | null;
  lastOutcome: string | null;
  lastError: string | null;
}

export interface PendingSummary {
  id: string;
  age_sec: number;
  ttl_sec: number;
  /** Pre-formatted order line, e.g. "BUY_LIMIT @ 4364.09 SL 4357.86 TP1 … (RR 1.8)". */
  order: string;
}

/**
 * An intraday session: the hours in which the first close outside its range may be entered.
 * London open is the rule as it has always traded; the others trade the rest of the day the same
 * way, each on the range of the six hours before it.
 */
export interface IntradaySessionOption {
  key: string;
  name: string;
  /** what the range is called: "Asian range", "03:00–09:00 New York range" */
  range: string;
  /** entries, minutes after midnight ET */
  from: number;
  to: number;
  /** the session alone in the replay of 2018–2024, four instruments, after costs */
  fills_per_week: number;
  mean_r: number;
}

export interface BotStatus {
  enabled: boolean;
  /**
   * after a restart (a deploy, a crash): `on` = GOLD_RESUME_LOOP is "true" in the server's
   * environment; `saved` = what the last Start or Stop wrote (null = nothing yet, or unreadable).
   * The loop runs again only when both say so. Absent on a server from before 17 Dec 2026.
   */
  resume_after_restart?: {
    on: boolean;
    saved: 'running' | 'stopped' | null;
    saved_at: string | null;
  };
  modes: GoldMode[];
  /** the intraday sessions the loop trades (absent from servers that only know London open) */
  intraday_sessions?: string[];
  /** every session there is to pick from, in the order of a trading day */
  intraday_session_options?: IntradaySessionOption[];
  /** Instruments the loop trades at the same time (not the one the page is viewing). */
  enabled_instruments: string[];
  tradable_modes: Record<string, GoldMode[]>;
  blocked_modes: Record<string, GoldMode[]>;
  max_open_positions_total: number;
  accountMode: string;
  /** which cTrader account the service signs in with (absent from servers that only know the environment's) */
  account?: CtraderSignIn;
  engine: string;
  ai_assist: boolean;
  instrument: InstrumentInfo;
  /** the build answering now (absent from servers older than 1.1.0) */
  app?: AppBuild;
  ctraderAuthorized: boolean;
  market: MarketStatus;
  markets: Record<string, MarketStatus>;
  price: TickPrice | null;
  prices: Record<string, TickPrice | null>;
  /** Keyed by mode. */
  pending: Record<string, PendingSummary>;
  /** Keyed by mode. */
  state: Record<string, ModeState>;
}

// ───────────────────────────── dashboard: trade windows ─────────────────────────────

/** window = scalp/intraday session windows · any = swing, any time the market is open · daily = position, one run a day */
export type ModeKind = 'window' | 'any' | 'daily';

export interface ModeWindowNow {
  mode: GoldMode;
  kind: ModeKind;
  /** bar length the loop runs this mode on, in minutes */
  bar_min: number;
  /** the market is open and the session lets this mode open a trade now */
  open: boolean;
  reason: string | null;
  /** ISO, open only: end of the current open stretch */
  until: string | null;
  /** ISO, closed only: first minute allowed again; null = not within 4 days */
  next: string | null;
  run_utc_hours?: number[];
  next_run?: string | null;
  /** picked for the loop (Bot → modes) */
  selected: boolean;
  /** this instrument may trade the mode at all; the loop runs modes that are selected and allowed */
  allowed: boolean;
}

export interface InstrumentWindows {
  key: string;
  name: string;
  emoji: string;
  in_loop: boolean;
  market: MarketStatus;
  /** minutes after midnight ET */
  hours: {
    open_et: number;
    close_et: number;
    daily_break_et: [number, number] | null;
    open_text: string;
  };
  /** minutes after midnight ET */
  session: {
    scalp: [number, number][];
    intraday: [number, number];
    /** the stretch of the day each selected intraday session trades, overlaps already settled */
    intraday_sessions?: {
      key: string;
      name: string;
      from: number;
      to: number;
    }[];
    blackouts: { from: number; to: number; label: string }[];
    friday_cutoff: number | null;
  };
  /** all four modes, each flagged selected / allowed */
  modes: ModeWindowNow[];
  blocked_modes: GoldMode[];
  /**
   * One character per slot. market: O open · B daily break · W weekend.
   * mode: T may trade · N news blackout · F Friday cutoff · X outside the window · C market closed.
   */
  strip: { market: string; modes: Partial<Record<GoldMode, string>> };
}

export interface TradeWindows {
  now: string;
  loop_enabled: boolean;
  /** ISO start of the strips (start of the current hour) */
  from: string;
  step_min: number;
  slots: number;
  instruments: InstrumentWindows[];
}

// ───────────────────────────── dashboard: modes / activity ─────────────────────────────

export interface ModeInfo {
  mode: GoldMode;
  horizon: string;
  tf_roles: string;
  ttl: number;
  rr_min: number;
  files: string[];
}

export interface ModesResponse {
  source: string;
  instrument: string;
  name_th: string;
  emoji: string;
  modes: ModeInfo[];
}

export type ActivityLevel = 'info' | 'ok' | 'warn' | 'error';

export interface ActivityEntry {
  id: number;
  ts: string;
  /** HH:mm:ss Bangkok. */
  bkk: string;
  level: ActivityLevel;
  mode: string | null;
  message: string;
}

export interface ActivityResponse {
  latest_id: number;
  entries: ActivityEntry[];
}

// ───────────────────────────── dashboard: settings / AI ─────────────────────────────

export type AiMode = 'off' | 'assist' | 'lead' | 'ai_only';
export type AiProvider = 'gemini' | 'claude';
export type AiStrictness = 'normal' | 'strict' | 'very_strict' | 'maximum';
export type AiGate = 'near_miss' | 'always' | 'setup_only';
export type ThinkingLevel = 'minimal' | 'low' | 'medium' | 'high';

export interface GeminiConfig {
  model: string;
  thinking_level: string;
  thinking: string;
  temperature: number;
  top_k: number;
  top_p: number;
  max_tokens: number;
  timeout_ms: number;
  has_key: boolean;
  api: string;
  strictness?: AiStrictness;
}

export interface AiCallUsage {
  date_utc: string;
  used: number;
  max: number;
  /** what is left under both caps; null = unlimited. */
  remaining: number | null;
  /** monthly cap (absent on a service older than 14 Dec 2026) */
  month_utc?: string;
  used_month?: number;
  /** 0 = unlimited */
  max_month?: number;
  remaining_month?: number | null;
  /** which cap is full */
  limit_hit?: 'day' | 'month' | null;
}

export interface BotSettings {
  risk_usd_per_trade: number;
  daily_max_loss_usd: number;
  max_open_positions: number;
  max_open_positions_total: number;
  /** Cached P&L of the UTC day; null until the bot has read it once. */
  daily_pnl: number | null;
  daily_stop_reset_at: string | null;
  scalp_max_per_day: number;
  min_confidence: number;
  max_lot: number;
  max_lot_by_instrument: Record<string, number>;
  loss_cooldown_bars: number;
  /** account floor: no new trade while the balance is below this (0 = no floor) */
  min_balance_usd: number;
  sizing: string;
  ai_assist: boolean;
  /** mode in effect (off when the provider key is missing) */
  ai_mode: AiMode;
  /** mode chosen on the dashboard */
  ai_mode_selected?: AiMode;
  ai_provider?: AiProvider;
  ai_strictness?: AiStrictness;
  ai_strictness_min_confidence?: number | null;
  claude?: { model: string; effort: string; has_key: boolean };
  engine?: 'ta' | 'ai';
  risk_profile?: RiskProfileState | null;
  /** how orders are handled right now (absent on a service older than Dec 2026) */
  rules?: RulesState;
  ai_gate: AiGate;
  /** trade review: an open trade or a waiting order is looked at again when a trigger fires, with or without the AI (absent on an older service) */
  trade_review?: TradeReviewState;
  /** the owner's switches on the trade review, each by itself (absent on a server from before them) */
  review_options?: ReviewOptionsState;
  /**
   * modes whose waiting orders are cancelled once the mode's window has closed; none = a window
   * stops new orders only (absent on a server from before the setting)
   */
  cancel_at_window_close?: WindowMode[];
  /**
   * day trend: "off", or instruments whose intraday breaks are traded on the side of the daily
   * trend only, each with its lookback in days ("XAUUSD=60"). Absent on an older service.
   */
  day_trend?: string;
  /** what the bot uses when nothing is set: the built-in default, in the same form */
  day_trend_default?: string;
  ai_max_calls_per_day: number;
  ai_max_calls_per_month?: number;
  ai_calls: AiCallUsage;
  ai: GeminiConfig;
  instrument: InstrumentInfo;
  /** env keys currently overridden from the dashboard. */
  overridden: string[];
}

/** Numeric fields `POST /api/dashboard/settings` accepts. */
export interface RiskSettingsUpdate {
  risk_usd_per_trade?: number;
  daily_max_loss_usd?: number;
  max_open_positions?: number;
  max_open_positions_total?: number;
  scalp_max_per_day?: number;
  min_confidence?: number;
  ai_max_calls_per_day?: number;
  ai_max_calls_per_month?: number;
  max_lot?: number;
  max_lot_eurusd?: number;
  max_lot_gbpusd?: number;
  max_lot_usdjpy?: number;
  max_lot_xauusd?: number;
  loss_cooldown_bars?: number;
  min_balance_usd?: number;
}

export interface AiSettingsUpdate {
  ai_mode?: AiMode;
  ai_gate?: AiGate;
  ai_thinking?: ThinkingLevel;
  ai_model?: string;
  ai_strictness?: AiStrictness;
}

/** off = never asked; advise = the answer is recorded and reported, nothing is changed; act = it is applied */
export type TradeReviewMode = 'off' | 'advise' | 'act';

export interface TradeReviewState {
  mode: TradeReviewMode;
  /** reviews a UTC day may spend (0 = no cap of its own) */
  max_per_day: number;
  used_today: number;
  /**
   * "AI review mode": whether an enabled review uses the AI. false (the default) = no AI call: a
   * waiting order out of reach is answered by its measured record, and the moments only an AI can
   * answer are not reviewed. true = every moment is put to the AI with the chart. A server from
   * before the setting does not send it (and always asks the AI).
   */
  ai?: boolean;
}

/** what a review may do to an open position */
export type ReviewAction = 'tighten' | 'close';
/** the modes that trade in windows of the day */
export type WindowMode = 'scalp' | 'intraday';

/**
 * The owner's switches on the trade review. They are settings of this app alone: saved here,
 * never read from the server's environment. The defaults are what the review did before they
 * existed: every moment, both answers, any confidence, 0.25R.
 */
export interface ReviewOptionsState {
  /** the moments of an open position that are reviewed (with the AI only) */
  position_moments: string[];
  /** the moments of a waiting order that are reviewed */
  order_moments: string[];
  /** what a review may do to an open position; none = positions are not reviewed */
  actions: ReviewAction[];
  /** the AI's confidence (0-10) from which its answer is applied; 0 = any */
  min_confidence: number;
  /** how far a stop moved by a review stays from the price, in R (0.25 to 3) */
  min_stop_gap_r: number;
}

export type SettingsUpdate = RiskSettingsUpdate &
  AiSettingsUpdate & {
    trade_review?: TradeReviewMode;
    trade_review_max_per_day?: number;
    /** "AI review mode": true = with the AI, false = without */
    trade_review_ai?: boolean;
    /** the review's switches: a list replaces the whole list ([] = none) */
    review_position_moments?: string[];
    review_order_moments?: string[];
    review_actions?: ReviewAction[];
    review_min_confidence?: number;
    review_min_stop_gap_r?: number;
    /** modes whose waiting orders are cancelled at the close of their window ([] = none) */
    cancel_at_window_close?: WindowMode[];
    /** "off" or a list like "XAUUSD=60" (5-250 days) */
    day_trend?: string;
  };

export interface AiModel {
  id: string;
  label: string;
  out?: number;
  provider?: AiProvider;
  /** AI modes this model can serve */
  modes?: AiMode[];
}

export interface AiModelsResponse {
  current: string;
  provider?: AiProvider;
  gemini_current?: string;
  claude_current?: string;
  has_gemini_key?: boolean;
  has_claude_key?: boolean;
  models: AiModel[];
  error?: string;
}

export interface AiResetResult extends AiCallUsage {
  reset_from: number;
}

export interface DailyStopResetResult {
  reset_at: string;
  pnl_before: number | null;
  daily_max_loss_usd: number;
}

// ───────────────────────────── dashboard: actions ─────────────────────────────

export interface AutomateRequest {
  enabled: boolean;
  modes?: GoldMode[];
  instruments?: string[];
  /** the intraday sessions to trade; left out = as they are */
  sessions?: string[];
}

export interface RunRequest {
  mode: GoldMode;
  force?: boolean;
}

export interface RunResult {
  decision: GoldDecision | null;
  outcome: string;
}

export interface ConfirmResult {
  uuid: string;
  decision: GoldDecision;
}

export interface RejectResult {
  rejected: boolean;
}

// ───────────────────────────── dashboard: records ─────────────────────────────

export interface NewsItem {
  source: string;
  title: string;
  pubDate: string;
  link: string;
  relevant: boolean;
}

export interface ArchiveEntry {
  /** "<mode>/<yyyymmdd_hhmmss>_<mode>.json" */
  file: string;
  mode: string;
  size: number;
  mtime: string;
  outcome: string;
}

/** An archived round. Its payload varies by engine and version, so it stays `unknown`. */
export type ArchiveFile = Record<string, unknown>;

export interface Position {
  /** RUNNING = filled, the position is live; WAITING = a limit/stop order that has not filled yet */
  state: 'RUNNING' | 'WAITING';
  /** for WAITING rows: the pending order's type (its price is `entry`) */
  orderType?: 'LIMIT' | 'STOP';
  /** position id (RUNNING) or order id (WAITING) */
  positionId: number;
  symbol: string;
  digits: number;
  side: 'BUY' | 'SELL';
  lots: number;
  entry: number;
  stopLoss: number | null;
  takeProfit: number | null;
  openedAt: number | null;
}

/** latest bid/ask from `GET /api/dashboard/quotes/stream` (`at` = ms since epoch) */
export interface Quote {
  bid: number;
  ask: number;
  at: number;
}

/** One row of the trade ledger (`GET /api/dashboard/trades`): a position of any instrument, kept forever. */
export interface LedgerTrade {
  positionId: number;
  symbol: string;
  side: 'BUY' | 'SELL';
  lots: number;
  digits: number;
  entry: number;
  stopLoss?: number;
  takeProfit?: number;
  openedAt: string;
  status: 'OPEN' | 'CLOSED';
  closedAt?: string;
  closePrice?: number;
  /** TP / SL = closed at its own level; MANUAL = market close; absent = read back from history */
  closeReason?: 'TP' | 'SL' | 'MANUAL' | 'TIME' | 'REVIEW';
  closedLots: number;
  grossUsd: number;
  commissionUsd: number;
  swapUsd: number;
  netUsd: number;
  mode?: string;
  strategy?: string;
  /** why it was opened, in short; null = the bot has no record of the order */
  why?: TradeWhyBrief | null;
}

/**
 * A waiting order of the bot that was cancelled before it filled: it never became a position, so
 * the ledger has no trade for it. From the order record the bot wrote.
 */
export interface CancelledOrder {
  orderUuid: string;
  /** the broker's id of the order; null = the broker never confirmed it */
  orderId: number | null;
  symbol: string;
  digits: number;
  side: 'BUY' | 'SELL';
  lots: number;
  /** LIMIT or STOP */
  orderType: string | null;
  /** the price it waited at */
  entry: number | null;
  stopLoss: number | null;
  takeProfit: number | null;
  sentAt: string;
  cancelledAt: string | null;
  mode: string | null;
  /** why the bot cancelled it, in its words */
  reason: string | null;
  /** why it was sent, in short */
  why: TradeWhyBrief | null;
}

export interface TradeWhyBrief {
  playbook: string | null;
  confidence: number | null;
  reason: string | null;
  ai_verdict: string | null;
  /** the intraday session it was opened in, by name ("New York open"); absent on older servers */
  session?: string | null;
  /** the last trade review that changed the trade (closed it, moved its stop); null = none, absent on older servers */
  review?: {
    trigger: string | null;
    why: string | null;
    action: string | null;
    confidence: number | null;
    reason: string | null;
  } | null;
}

/** one trade review of an order: which trigger fired, what the AI answered, what was done */
export interface TradeWhyReview {
  at: string | null;
  /** 'position' = the trade was running, 'order' = it was still waiting to fill */
  kind: string | null;
  trigger: string | null;
  /** the trigger in words, with the figures of that moment */
  why: string | null;
  /** the setting the review ran under: 'advise' = nothing was changed */
  mode: string | null;
  price: number | null;
  open_r: number | null;
  best_r: number | null;
  stop: number | null;
  target: number | null;
  /** HOLD / TIGHTEN / CLOSE for a running trade, KEEP / CANCEL for a waiting order */
  action: string | null;
  new_stop: number | null;
  confidence: number | null;
  reason: string | null;
  /** 'record' = the measured record answered and the AI was not asked */
  by?: 'record';
  applied: boolean;
  note: string | null;
}

/** GET /dashboard/trades/:positionId/why — everything the bot stored when it sent the order */
export interface TradeWhy {
  /** false = no order record of the bot: opened by hand, by another program, or before records were kept */
  recorded: boolean;
  order_uuid: string | null;
  mode: string | null;
  /** 'ta' = the rules proposed the trade; 'ai' = the AI did */
  engine: string | null;
  order_type: string | null;
  sent_at: string | null;
  decided: {
    playbook: string | null;
    confidence: number | null;
    reason: string | null;
    summary: string | null;
    invalidation: string | null;
    entry: number | null;
    sl: number | null;
    tp: number | null;
    rr: number | null;
  };
  rule: {
    order_type: string | null;
    entry: number | null;
    sl: number | null;
    tp: number | null;
    size: string | null;
    confidence: number | null;
    playbook: string | null;
    reason: string | null;
  } | null;
  ai: {
    verdict: string | null;
    veto_reason: string | null;
    confidence: number | null;
    size: string | null;
    reason: string | null;
    risk_note: string | null;
    key_levels: string | null;
    news_risk: string | null;
  } | null;
  /** the intraday session of the round; null = none stored, absent on older servers */
  session?: {
    key: string;
    name: string;
    range: string;
    entries: string;
  } | null;
  sizing: {
    risk_usd: number | null;
    size: string | null;
    effective_size: string | null;
    sl_distance: number | null;
    raw_lots: number | null;
    lots: number | null;
    max_lot: number | null;
  } | null;
  guards: Record<string, unknown> | null;
  market: {
    bid: number | null;
    ask: number | null;
    spread: number | null;
  } | null;
  settings: {
    risk_profile: string | null;
    config_hash: string | null;
    app_version: string | null;
    ai_mode: string | null;
    ai_model: string | null;
    ai_strictness: string | null;
    risk: Record<string, unknown> | null;
  };
  archive_file: string | null;
  /** every trade review of the order, oldest first; absent on older servers */
  reviews?: TradeWhyReview[];
}

export interface LedgerResponse {
  trades: LedgerTrade[];
  /** when asked for: the waiting orders of this page's stretch of time that were cancelled before they filled */
  cancelled?: CancelledOrder[];
  summary: {
    open: number;
    closed: number;
    wins: number;
    net_usd: number;
    gross_usd: number;
    /** when asked for: every such cancelled order of the range */
    cancelled?: number;
  };
  /**
   * the figures of the closed trades of the same range and instruments as `summary`, not of one
   * page (absent on a server from before them)
   */
  stats?: LedgerStats;
  /** every instrument of the ledger, whatever the range and the instruments picked: what can be picked */
  symbols?: string[];
  /** cursor for the next page (the time of the last row), null on the last page */
  next_before: number | null;
}

/** one split of the closed trades: an instrument, a side, a mode or what closed the trade */
export interface LedgerStatGroup {
  key: string;
  closed: number;
  wins: number;
  losses: number;
  /** 0-100, one decimal; null = nothing closed */
  win_rate: number | null;
  net_usd: number;
}

/** the figures of the trade log (src/trades/ledger-stats.ts); a win is a net result above zero */
export interface LedgerStats {
  closed: number;
  wins: number;
  losses: number;
  breakeven: number;
  win_rate: number | null;
  net_usd: number;
  gross_usd: number;
  commission_usd: number;
  swap_usd: number;
  profit_usd: number;
  /** negative */
  loss_usd: number;
  /** null = no losing trade to divide by */
  profit_factor: number | null;
  avg_win_usd: number | null;
  avg_loss_usd: number | null;
  payoff: number | null;
  expectancy_usd: number | null;
  best_usd: number | null;
  worst_usd: number | null;
  avg_hold_min: number | null;
  median_hold_min: number | null;
  lots: number;
  max_win_streak: number;
  max_loss_streak: number;
  /** the run the log ends on; null = none (nothing closed, or the last trade broke even) */
  current_streak: { kind: 'win' | 'loss'; n: number } | null;
  /** the deepest fall of the running net from its own peak, positive */
  max_drawdown_usd: number;
  /** the running net after each close, oldest first */
  curve: { t: number; v: number }[];
  /**
   * Is the net result more than luck? The mean net result of an opening day against zero
   * (one-sided t-test, by day because the trades of one day rise and fall together): `days` =
   * opening days with a closed trade; `p` = the chance that trading with no edge shows a mean day
   * at least this good over as many days; `days_needed` = days it would take at this mean and
   * spread for p to reach 0.05 (null when the mean is not above zero). Absent on an older server.
   */
  luck?: {
    days: number;
    t: number | null;
    p: number | null;
    days_needed: number | null;
  };
  /**
   * How one-sided the trades are on the dollar: the side most take (selling EURUSD and buying
   * USDJPY are both long the dollar), how many take it and their share in %. null = no trade with
   * the dollar in its symbol. Absent on an older server.
   */
  one_bet?: {
    side: 'long USD' | 'short USD';
    trades: number;
    share: number;
  } | null;
  by_symbol: LedgerStatGroup[];
  by_side: LedgerStatGroup[];
  by_mode: LedgerStatGroup[];
  by_reason: LedgerStatGroup[];
}

export interface TradeRow {
  closed_utc: string;
  position_id: number;
  side: 'BUY' | 'SELL';
  lots: number;
  entry: number;
  close: number;
  gross_usd: number;
  net_usd: number;
  strategy: string;
  h4_trend: 'UP' | 'DOWN' | 'n/a';
  with_trend: boolean | null;
  /**
   * What closed it. TIME and REVIEW = the bot closed it itself. From the trade ledger's reading of
   * the closing order: MANUAL = a market close by hand; LOCK, TRAIL, TIGHTENED, MOVED = at a stop
   * that was moved after the entry (the +1R lock, the trail, a trade review, not known by what).
   * `other` = not known (features/history/exitKinds.ts has the wording shown).
   */
  exit_kind:
    | 'SL'
    | 'TP'
    | 'TIME'
    | 'REVIEW'
    | 'LOCK'
    | 'TRAIL'
    | 'TIGHTENED'
    | 'MOVED'
    | 'MANUAL'
    | 'other'
    | 'n/a';
  /** minutes from the opening deal to the close; null = the opening is outside the period read */
  hold_min: number | null;
  entry_reason: string | null;
  playbook: string | null;
  archive_file: string | null;
  /** risk profile at entry ("custom" when none was applied; null for orders older than profiles) */
  risk_profile?: string | null;
  /** id of the exact configuration at entry; the full snapshot is in the archive round and the order */
  config_hash?: string | null;
  /** the instrument of the trade; not sent by older servers (the UI falls back to `HistoryResponse.instrument`) */
  instrument?: string;
}

export interface TradeAgg {
  trades: number;
  wins: number;
  losses: number;
  winrate: number;
  net_usd: number;
}

export interface HistoryResponse {
  days: number;
  /** "ALL" = every instrument the bot has a profile for; else the one instrument the rows are of */
  instrument: string;
  account_mode: string;
  summary: TradeAgg;
  with_h4_trend: TradeAgg;
  against_h4_trend: TradeAgg;
  by_strategy: Record<string, TradeAgg>;
  by_side: Record<'BUY' | 'SELL', TradeAgg>;
  /** the sums per instrument; absent on older servers */
  by_instrument?: Record<string, TradeAgg>;
  /** closing deals on symbols the bot has no profile for: not in `trades`; absent on older servers */
  other_symbol_deals?: number;
  trades: TradeRow[];
}

// ───────────────────────────── why no trade ─────────────────────────────

/** one way rounds ended on a day, with how often */
export interface WhyReason {
  kind: string;
  label: string;
  count: number;
  instruments: Record<string, number>;
  /** the full text of the latest round that ended this way */
  example: string;
  last_at: string;
}

export interface WhyMode {
  mode: string;
  rounds: number;
  /** rounds in which the mode was allowed to trade (inside its window, market open) */
  eligible: number;
  orders: number;
  reasons: WhyReason[];
}

/** why the bot did or did not trade on a UTC day */
export interface WhySummary {
  day: string;
  rounds: number;
  eligible: number;
  orders: number;
  modes: WhyMode[];
  headline: string;
  /** the days the bot can answer for, oldest first */
  days: string[];
  today: string;
  loop_enabled: boolean;
}

// ───────────────────────────── account ─────────────────────────────

export interface AccountSummary {
  available: boolean;
  accountId: number | null;
  mode: string;
  balance: number | null;
  currency: 'USD';
  leverage: number | null;
  updatedAt: string | null;
  error?: string;
}

// ───────────────────────────── risk profiles ─────────────────────────────

export type AmountUnit = 'usd' | 'pct';
export interface Amount {
  unit: AmountUnit;
  value: number;
}

/** how orders are handled: every key set, as the service reports it */
export interface RulesState {
  /** per mode: "<target>:<stop>" in multiples of the rule's stop distance, or "rule" = the rule's own levels */
  exit: Record<GoldMode, string>;
  /** per mode: minutes a setup may wait for its fill; 0 = no cap */
  max_wait_min: Record<GoldMode, number>;
  /** share of the stop distance the swap of a swing/position trade may cost; 0 = no check */
  swap_max_cost_r: number;
  /** New York time a scalp position goes flat, or "off" */
  scalp_flat_et: string;
  /** modes whose waiting order is cancelled once the rule stops proposing it */
  cancel_stale: GoldMode[];
  /** waiting entry orders are cancelled once the loop has been off for five minutes */
  cancel_on_stop: boolean;
}

/** the rules a profile carries; a key left out gets its built-in value when the profile is applied */
export interface ProfileRules {
  exit?: Partial<Record<GoldMode, string>>;
  max_wait_min?: Partial<Record<GoldMode, number>>;
  swap_max_cost_r?: number;
  scalp_flat_et?: string;
  cancel_stale?: GoldMode[];
  cancel_on_stop?: boolean;
}

/** whether the AI checks the trades the rules propose (a profile never switches on lead or AI-only) */
export interface ProfileAi {
  mode: 'off' | 'assist';
  strictness?: AiStrictness;
}

/** a settings value a profile sets: limits are numbers, the AI and the rules are words */
export type ProfileSetting = number | string | boolean;

export interface RiskProfileValues {
  risk_per_trade: Amount;
  daily_max_loss: Amount;
  max_open_positions: number;
  max_open_positions_total: number;
  min_confidence: number;
  loss_cooldown_bars: number;
  scalp_max_per_day: number;
  max_lot?: Partial<Record<string, number>>;
  /** the modes and instruments that go with these limits; applying the profile ticks them (the loop is not started) */
  strategy?: { modes: GoldMode[]; instruments: string[]; sessions?: string[] };
  /** account floor: below this balance nothing new is opened */
  min_balance?: Amount;
  /** the AI that goes with these limits; missing = the AI settings are left alone */
  ai?: ProfileAi;
  /** how orders are handled; missing = the rule settings are left alone */
  rules?: ProfileRules;
}

export interface RiskProfile {
  id: string;
  name: string;
  description: string;
  builtIn: boolean;
  values: RiskProfileValues;
  /** settings for the current balance; null when a % needs a balance that is not available */
  resolved: Record<string, ProfileSetting> | null;
  createdBy: string | null;
  updatedAt: string | null;
}

export interface RiskProfileState {
  id: string;
  name: string;
  modified: boolean;
  changed: string[];
}

export interface RiskProfilesResponse {
  balance: number | null;
  active: RiskProfileState | null;
  profiles: RiskProfile[];
}

export interface RiskProfileInput {
  name: string;
  description?: string;
  values: RiskProfileValues;
}

export interface ApplyProfileResult {
  profile: { id: string; name: string };
  applied: Record<string, ProfileSetting>;
  /** the loop selection the profile set, when it carries one */
  strategy?: {
    modes: GoldMode[];
    instruments: string[];
    sessions?: string[];
  } | null;
  /** what was applied differently from the profile, and why (an AI check without its key) */
  notes?: string[];
  settings: BotSettings;
}

// ───────────────────────────── chart ─────────────────────────────

export type ChartTimeframe = 'M1' | 'M5' | 'M15' | 'M30' | 'H1' | 'H4' | 'D1';

export interface ChartSource {
  id: string;
  label: string;
  kind: 'broker' | 'tradingview';
}

export interface ChartSourcesResponse {
  symbol: string;
  sources: ChartSource[];
}

export interface ChartBar {
  /** unix seconds, UTC */
  time: number;
  open: number;
  high: number;
  low: number;
  close: number;
  volume: number;
}

export interface ChartBarsResponse {
  symbol: string;
  source: string;
  tf: ChartTimeframe;
  bars: ChartBar[];
}

// ───────────────────────────── strategy (zTraderActor) ─────────────────────────────

export interface ActorSymbolLive {
  symbol: string;
  price: number | null;
  rsi: number | null;
  ema: number | null;
  lastUpdate: string | null;
  hasReceived: boolean;
}

export type ActorState =
  | {
      available: true;
      isRunning: boolean;
      symbols: string[];
      mode: string;
      maxPositions: number;
      modes: string[];
      symbolsLive: ActorSymbolLive[];
    }
  | { available: false; reason: string };

export interface ActorLogEntry {
  id: number;
  ts: string;
  type: 'info' | 'error';
  message: string;
  channel: 'order' | 'system';
}

export type ActorLogs =
  | { latestId: number; entries: ActorLogEntry[] }
  | { available: false; reason: string };

// ───────────────────────────── cTrader accounts ─────────────────────────────

export type CtraderMode = 'DEMO' | 'LIVE';

/** which account the service signs in with and whether it is signed in */
export interface CtraderSignIn {
  /** 'environment' = the account the server's environment describes · 'app' = one saved in the app */
  source: 'environment' | 'app';
  label: string;
  mode: string;
  accountId: number | null;
  authorized: boolean;
  /** why the service is not signing in; null = it signs in */
  held: string | null;
  /** what to do while it is held, in order (absent from a server from before them) */
  steps?: string[];
}

/** a token as the server shows it: whether it is there, and its last four characters */
export interface CtraderTokenView {
  set: boolean;
  last4: string | null;
}

export interface CtraderSavedAccount {
  id: string;
  label: string;
  mode: CtraderMode;
  accountId: number;
  /** 'own' = its own tokens · 'server' = the server's tokens */
  tokens: 'own' | 'server';
  accessToken: CtraderTokenView;
  refreshToken: CtraderTokenView;
  /** 'server' = the application of the environment (APP_ID) · 'own' = the one saved with the account */
  application: 'server' | 'own';
  /** of its own application: saved or not, and the end of the client id */
  clientId: CtraderTokenView;
  /** the client secret: saved or not, nothing else */
  clientSecret: { set: boolean };
  /** false = its tokens or its application no longer open and have to be entered again */
  readable: boolean;
  expiresAt: string | null;
  refreshedAt: string | null;
  createdAt: string | null;
  createdBy: string | null;
  selected: boolean;
  running: boolean;
}

export interface CtraderAccounts {
  environment: {
    label: string;
    mode: CtraderMode;
    accountId: number | null;
    selected: boolean;
    running: boolean;
  };
  accounts: CtraderSavedAccount[];
  /** the application of the environment: whether APP_ID / APP_SECRET are set, and the end of APP_ID */
  serverApplication: { available: boolean; clientIdLast4: string | null };
  /** "environment" or the id of a saved account */
  selected: string;
  running: string | null;
  /** the selection differs from what runs: the service is signed out until it is restarted */
  restartRequired: boolean;
  /** what is left to do while `restartRequired`, in order */
  pendingSteps?: string[];
  signIn: CtraderSignIn;
}

/** what is left to do after a change that worked, in order; empty = nothing */
export interface CtraderFollowUp {
  next?: string[];
}

export interface CtraderActivateResult
  extends CtraderAccounts, CtraderFollowUp {
  changed: boolean;
  unchecked: string[];
}

export interface SaveCtraderAccountRequest {
  label: string;
  mode: CtraderMode;
  accountId: number;
  accessToken?: string;
  refreshToken?: string;
  /** its own Open API application: both, or neither (= the server's) */
  clientId?: string;
  clientSecret?: string;
}

export interface UpdateCtraderAccountRequest {
  label?: string;
  accessToken?: string;
  refreshToken?: string;
  /** "server" = the server's application from now on · "own" = its own, with clientId and clientSecret */
  application?: 'server' | 'own';
  clientId?: string;
  clientSecret?: string;
  /** true = its own tokens are removed and it signs in with the server's */
  useServerTokens?: boolean;
}

export interface ActivateCtraderAccountRequest {
  /** "environment" or the id of a saved account */
  target: string;
  /** the word LIVE, typed by the admin, for a LIVE account */
  confirm?: string;
  acknowledgeUnchecked?: boolean;
}

// ───────────────────────────── data access keys ─────────────────────────────

/** a read-only data key as the server shows it: never the key, only its first characters */
export interface DataKey {
  id: string;
  label: string;
  /** "zt_data_Ab12Cd…" */
  prefix: string;
  createdAt: string | null;
  createdBy: string | null;
  expiresAt: string;
  lastUsedAt: string | null;
  revokedAt: string | null;
  state: 'active' | 'expired' | 'revoked';
}

/** the answer to creating one: the only time the key itself is sent */
export interface CreatedDataKey extends DataKey {
  key: string;
}

/** one step of "Test connection": done, failed here, or not run (null) */
export interface CtraderTestStep {
  name: 'connect' | 'application' | 'token' | 'account' | 'trader';
  ok: boolean | null;
  ms: number | null;
  detail: string | null;
}

/** the answer of "Test connection": no token, no secret, the account id by its last four digits */
export interface CtraderTestResult {
  ok: boolean;
  account: { label: string; mode: string; accountId: string | null };
  steps: CtraderTestStep[];
  trader?: {
    balance: number | null;
    currency: string | null;
    leverage: number | null;
    broker: string | null;
    live: boolean | null;
  };
  error?: { code: string; step: string; message: string; steps: string[] };
  testedAt: string;
}
