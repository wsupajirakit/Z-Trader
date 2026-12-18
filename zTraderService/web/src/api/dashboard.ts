import { api, buildUrl, download } from './client';
import type {
  ActivityResponse,
  AiModelsResponse,
  AiResetResult,
  ArchiveEntry,
  ArchiveFile,
  AutomateRequest,
  BotSettings,
  BotStatus,
  ConfirmResult,
  DailyStopResetResult,
  GoldMode,
  HistoryResponse,
  InstrumentsResponse,
  LedgerResponse,
  ModesResponse,
  NewsItem,
  Position,
  RejectResult,
  RunRequest,
  RunResult,
  SettingsUpdate,
  TradeWhy,
  TradeWindows,
  WhySummary,
} from './types';

const base = '/api/dashboard';

/** Raw JSON URL of an archived round (opened in a new tab; the session cookie authorises it). */
export function archiveFileUrl(
  mode: string,
  file: string,
  full = false,
): string {
  const path = `${base}/archive/${encodeURIComponent(mode)}/${encodeURIComponent(file)}`;
  return full ? `${path}?full=1` : path;
}

export const dashboardApi = {
  // ---- reads (viewer) ----
  status: (signal?: AbortSignal) =>
    api.get<BotStatus>(`${base}/status`, { signal }),
  modes: (signal?: AbortSignal) =>
    api.get<ModesResponse>(`${base}/modes`, { signal }),
  tradeWindows: (signal?: AbortSignal) =>
    api.get<TradeWindows>(`${base}/trade-windows`, { signal }),
  instruments: (signal?: AbortSignal) =>
    api.get<InstrumentsResponse>(`${base}/instruments`, { signal }),
  activity: (after: number, signal?: AbortSignal) =>
    api.get<ActivityResponse>(`${base}/activity`, { query: { after }, signal }),
  settings: (signal?: AbortSignal) =>
    api.get<BotSettings>(`${base}/settings`, { signal }),
  why: (day: string | undefined, signal?: AbortSignal) =>
    // the server answers from memory: ten seconds without an answer is a dead connection
    api.get<WhySummary>(`${base}/why`, {
      query: { day },
      signal,
      timeoutMs: 10_000,
    }),
  news: (limit: number, signal?: AbortSignal) =>
    api.get<NewsItem[]>(`${base}/news`, { query: { limit }, signal }),
  archive: (
    params: { mode?: GoldMode | undefined; limit: number },
    signal?: AbortSignal,
  ) => api.get<ArchiveEntry[]>(`${base}/archive`, { query: params, signal }),
  archiveFile: (
    mode: string,
    file: string,
    full: boolean,
    signal?: AbortSignal,
  ) => api.get<ArchiveFile>(archiveFileUrl(mode, file, full), { signal }),
  positions: (signal?: AbortSignal) =>
    api.get<Position[]>(`${base}/positions`, { signal }),
  trades: (
    q: {
      status?: 'open' | 'closed' | 'all';
      limit?: number;
      before?: number;
      /** opened at or after it (ms) */
      from?: number;
      /** opened before it (ms) */
      to?: number;
      /** 1 = with the waiting orders the bot cancelled before they filled */
      cancelled?: 1;
      /** only these instruments, comma separated: the rows, the totals and the figures are of them */
      symbol?: string;
    },
    signal?: AbortSignal,
  ) => api.get<LedgerResponse>(`${base}/trades`, { query: { ...q }, signal }),
  /**
   * the whole of a filter of the trade log as a file: json = every trade with all the bot stored
   * about it, csv = one flat row a trade (at most 5,000 trades; a header says when it was cut)
   */
  tradesExport: (
    format: 'json' | 'csv',
    q: { from?: number; to?: number; symbol?: string },
  ) => download(`${base}/trades/export`, { format, ...q }),
  /** why a position was opened: what the bot stored when it sent the order */
  tradeWhy: (positionId: number, signal?: AbortSignal) =>
    api.get<TradeWhy>(`${base}/trades/${positionId}/why`, { signal }),
  /** the same for a waiting order that never became a position, by the order's own id */
  orderWhy: (uuid: string, signal?: AbortSignal) =>
    api.get<TradeWhy>(`${base}/orders/${encodeURIComponent(uuid)}/why`, {
      signal,
    }),
  /** EventSource URL for live bid/ask of these instruments (same origin, the session cookie authorises it) */
  quotesStreamUrl: (symbols: readonly string[]) =>
    buildUrl(`${base}/quotes/stream`, { symbols: symbols.join(',') }),
  /** closed trades of every instrument the bot trades */
  history: (days: number, signal?: AbortSignal) =>
    api.get<HistoryResponse>(`${base}/history`, {
      query: { days, instrument: 'all' },
      signal,
    }),
  aiModels: (signal?: AbortSignal) =>
    api.get<AiModelsResponse>(`${base}/ai/models`, { signal }),

  // ---- actions (operator) ----
  setInstrument: (symbol: string) =>
    api.post<BotStatus>(`${base}/instrument`, { symbol }),
  saveSettings: (body: SettingsUpdate) =>
    api.post<BotSettings>(`${base}/settings`, body),
  resetDailyStop: () =>
    api.post<DailyStopResetResult>(`${base}/daily-stop/reset`),
  resetAiCalls: () => api.post<AiResetResult>(`${base}/ai/reset-calls`),
  automate: (body: AutomateRequest) =>
    api.post<BotStatus>(`${base}/automate`, body),
  run: (body: RunRequest) => api.post<RunResult>(`${base}/run`, body),
  analyze: (body: RunRequest) => api.post<RunResult>(`${base}/analyze`, body),
  confirm: (mode: GoldMode, id: string) =>
    api.post<ConfirmResult>(`${base}/confirm`, { mode, id }),
  reject: (mode: GoldMode, id: string, reason: string) =>
    api.post<RejectResult>(`${base}/reject`, { mode, id, reason }),
};
