import { useSyncExternalStore } from 'react';
import type { ChartTimeframe } from '../api/types';
import { DEFAULT_PAGE_SIZE, pageSizeOr } from '../lib/paging';

export type WorkspaceId = 'trader' | 'ai' | 'risk' | 'ops';

export interface LayoutItemPref {
  i: string;
  x: number;
  y: number;
  w: number;
  h: number;
}

export interface TerminalPrefs {
  railExpanded: boolean;
  contextRail: boolean;
  tickerTape: boolean;
  workspace: WorkspaceId;
  /** symbol on the chart; null = follow the bot's active instrument */
  chartSymbol: string | null;
  chartTf: ChartTimeframe;
  /** chosen chart data source per symbol */
  chartSource: Record<string, string>;
  /** saved Launchpad layouts per workspace */
  layouts: Partial<Record<WorkspaceId, LayoutItemPref[]>>;
  /** trade analytics: the sums and the chart are unfolded */
  analyticsSummary: boolean;
  /** trade analytics: the table of trades is unfolded */
  analyticsTrades: boolean;
  /** rows a page of the paged tables: one choice for all of them */
  tableRows: number;
  /** ids of the panels that are minimized (Bot page); a minimized panel is never gone, only docked */
  minimized: string[];
  /** ids of what is folded: a group inside a panel, a panel of a workspace. Anything not listed is open */
  folded: string[];
}

const STORAGE_KEY = 'zt:terminal:v1';
const TIMEFRAMES: readonly ChartTimeframe[] = [
  'M1',
  'M5',
  'M15',
  'M30',
  'H1',
  'H4',
  'D1',
];
const WORKSPACES: readonly WorkspaceId[] = ['trader', 'ai', 'risk', 'ops'];

export const DEFAULT_PREFS: TerminalPrefs = {
  railExpanded: false,
  contextRail: true,
  tickerTape: true,
  workspace: 'trader',
  chartSymbol: null,
  chartTf: 'M15',
  chartSource: {},
  layouts: {},
  analyticsSummary: true,
  analyticsTrades: true,
  tableRows: DEFAULT_PAGE_SIZE,
  minimized: [],
  folded: [],
};

function load(): TerminalPrefs {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return DEFAULT_PREFS;
    const p = JSON.parse(raw) as Partial<TerminalPrefs>;
    const ws = WORKSPACES.find((w) => w === p.workspace) ?? 'trader';
    const tf = TIMEFRAMES.find((t) => t === p.chartTf) ?? 'M15';
    return {
      ...DEFAULT_PREFS,
      ...p,
      workspace: ws,
      chartTf: tf,
      chartSource: typeof p.chartSource === 'object' ? p.chartSource : {},
      layouts: typeof p.layouts === 'object' ? p.layouts : {},
      // anything but a saved "folded" is unfolded
      analyticsSummary: p.analyticsSummary !== false,
      analyticsTrades: p.analyticsTrades !== false,
      tableRows: pageSizeOr(p.tableRows),
      minimized: Array.isArray(p.minimized)
        ? p.minimized.filter((x): x is string => typeof x === 'string')
        : [],
      folded: Array.isArray(p.folded)
        ? p.folded.filter((x): x is string => typeof x === 'string')
        : [],
    };
  } catch {
    return DEFAULT_PREFS;
  }
}

let state: TerminalPrefs =
  typeof localStorage === 'undefined' ? DEFAULT_PREFS : load();
const listeners = new Set<() => void>();

function subscribe(l: () => void) {
  listeners.add(l);
  return () => {
    listeners.delete(l);
  };
}

/** UI preferences of the terminal (rail, workspace, chart symbol/source/timeframe, layouts, what is folded or minimized, rows a page), kept in localStorage */
export const terminalStore = {
  get: () => state,
  set(
    patch:
      Partial<TerminalPrefs> | ((s: TerminalPrefs) => Partial<TerminalPrefs>),
  ) {
    const next = {
      ...state,
      ...(typeof patch === 'function' ? patch(state) : patch),
    };
    state = next;
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(next));
    } catch {
      /* private mode / quota: keep in memory */
    }
    for (const l of listeners) l();
  },
  reset() {
    state = DEFAULT_PREFS;
    try {
      localStorage.removeItem(STORAGE_KEY);
    } catch {
      /* ignore */
    }
    for (const l of listeners) l();
  },
};

export function useTerminalPrefs(): TerminalPrefs {
  return useSyncExternalStore(subscribe, terminalStore.get, terminalStore.get);
}

/** fold or unfold what is remembered under this id */
export function toggleFold(id: string) {
  terminalStore.set((p) => ({
    folded: p.folded.includes(id)
      ? p.folded.filter((x) => x !== id)
      : [...p.folded, id],
  }));
}

/** whether the group or panel remembered under this id is open, and the switch for it */
export function useFold(id: string): [open: boolean, toggle: () => void] {
  const { folded } = useTerminalPrefs();
  return [
    !folded.includes(id),
    () => {
      toggleFold(id);
    },
  ];
}

const setTableRows = (n: number) => {
  terminalStore.set({ tableRows: n });
};

/** the rows-a-page choice of the paged tables, as DataTable's `pagination` takes it */
export function useTableRows(): {
  pageSize: number;
  onPageSizeChange: (n: number) => void;
} {
  const { tableRows } = useTerminalPrefs();
  return { pageSize: tableRows, onPageSizeChange: setTableRows };
}

/** minimize a panel, or bring a minimized one back */
export function toggleMinimized(id: string) {
  terminalStore.set((p) => ({
    minimized: p.minimized.includes(id)
      ? p.minimized.filter((x) => x !== id)
      : [...p.minimized, id],
  }));
}

export { TIMEFRAMES };
