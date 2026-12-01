import type {
  GoldMode,
  InstrumentWindows,
  ModeWindowNow,
  TradeWindows,
} from '../../api/types';
import type { DotState } from '../../components/StatusDot';

export const MODE_LABEL: Record<GoldMode, string> = {
  scalp: 'Scalp',
  intraday: 'Intraday',
  swing: 'Swing',
  position: 'Position',
};

const MIN = 60_000;
const DAY_MIN = 24 * 60;
const DAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'] as const;

/** minutes after midnight → "02:30" */
export const hhmm = (m: number): string =>
  `${String(Math.floor(m / 60)).padStart(2, '0')}:${String(m % 60).padStart(2, '0')}`;

/** "25 min" · "2 h 05 min" · "1 d 3 h" */
export function fmtIn(ms: number): string {
  const m = Math.max(0, Math.round(ms / MIN));
  if (m < 60) return `${m} min`;
  if (m < DAY_MIN)
    return `${Math.floor(m / 60)} h ${String(m % 60).padStart(2, '0')} min`;
  return `${Math.floor(m / DAY_MIN)} d ${Math.floor((m % DAY_MIN) / 60)} h`;
}

const clocks = new Map<string, Intl.DateTimeFormat>();
const days = new Map<string, Intl.DateTimeFormat>();
function clock(tz: string): Intl.DateTimeFormat {
  let f = clocks.get(tz);
  if (!f) {
    f = new Intl.DateTimeFormat('en-GB', {
      timeZone: tz,
      hour: '2-digit',
      minute: '2-digit',
      hourCycle: 'h23',
    });
    clocks.set(tz, f);
  }
  return f;
}
/** "Wed" */
export function weekdayOf(at: Date, tz: string): string {
  let f = days.get(tz);
  if (!f) {
    f = new Intl.DateTimeFormat('en-GB', { timeZone: tz, weekday: 'short' });
    days.set(tz, f);
  }
  return f.format(at);
}

export const BKK = 'Asia/Bangkok';
export const ET = 'America/New_York';

/** "14:00", or "Wed 14:00" when it is not today in that zone */
export function fmtAt(at: Date | string, now: Date, tz = BKK): string {
  const d = typeof at === 'string' ? new Date(at) : at;
  const day =
    weekdayOf(d, tz) === weekdayOf(now, tz) ? '' : `${weekdayOf(d, tz)} `;
  return `${day}${clock(tz).format(d)}`;
}

/** "14:00" — clock time only */
export const clockAt = (at: Date, tz = BKK): string => clock(tz).format(at);

/** minutes a zone is ahead of UTC at `at` (New York in winter: −300) */
export function tzOffsetMin(tz: string, at: Date): number {
  const parts = new Intl.DateTimeFormat('en-US', {
    timeZone: tz,
    hourCycle: 'h23',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
  }).formatToParts(at);
  const n = (t: string) => Number(parts.find((p) => p.type === t)?.value);
  const wall = Date.UTC(
    n('year'),
    n('month') - 1,
    n('day'),
    n('hour') % 24,
    n('minute'),
  );
  return Math.round((wall - Math.floor(at.getTime() / MIN) * MIN) / MIN);
}

/** Bangkok minus New York, in minutes, at `at` (720 in winter, 660 in US summer time) */
const bkkMinusEt = (at: Date) => tzOffsetMin(BKK, at) - tzOffsetMin(ET, at);

/**
 * An ET clock time as Bangkok time, with New York's offset on `at` (EST or EDT):
 * "14:30", or "05:05 +1d" when it lands on the next Bangkok day.
 */
export function etToBkk(minEt: number, at: Date): string {
  const m = minEt + bkkMinusEt(at);
  const day = Math.floor(m / DAY_MIN);
  const clockMin = ((m % DAY_MIN) + DAY_MIN) % DAY_MIN;
  return `${hhmm(clockMin)}${day > 0 ? ' +1d' : day < 0 ? ' −1d' : ''}`;
}

/** an ET weekday + clock time as a Bangkok weekday + clock time: (0 Sun, 17:05 ET) → "Mon 05:05" */
export function etDayToBkk(dow: number, minEt: number, at: Date): string {
  const m = minEt + bkkMinusEt(at);
  const day = (((dow + Math.floor(m / DAY_MIN)) % 7) + 7) % 7;
  return `${DAYS[day] ?? ''} ${hhmm(((m % DAY_MIN) + DAY_MIN) % DAY_MIN)}`;
}

/** "14:30–19:00" in Bangkok (clock times only) */
export function bkkRange([a, b]: readonly [number, number], at: Date): string {
  const t = (m: number) => etToBkk(m, at).replace(/ [+−]1d$/, '');
  return `${t(a)}–${t(b)}`;
}

/** "02:30–07:00 ET" */
export const etRange = ([a, b]: readonly [number, number]): string =>
  `${hhmm(a)}–${hhmm(b)} ET`;

/** "02:30–07:00 ET (14:30–19:00 BKK)" */
export function windowText(w: readonly [number, number], at: Date): string {
  return `${etRange(w)} (${bkkRange(w, at)} BKK)`;
}

export interface Run {
  ch: string;
  start: number;
  len: number;
}

/** "XXTTTN" → [{X,0,2},{T,2,3},{N,5,1}] */
export function runs(strip: string): Run[] {
  const out: Run[] = [];
  for (let i = 0; i < strip.length; i++) {
    const ch = strip.charAt(i);
    const last = out.at(-1);
    if (last?.ch === ch) last.len++;
    else out.push({ ch, start: i, len: 1 });
  }
  return out;
}

const byTime = (dir: 1 | -1) => (isos: (string | null | undefined)[]) =>
  isos
    .filter((x): x is string => !!x)
    .sort((a, b) => dir * (Date.parse(a) - Date.parse(b)))[0] ?? null;
const earliest = byTime(1);
const latest = byTime(-1);

/** modes the loop runs on this instrument: picked for the loop and allowed on it */
export const loopModes = (i: InstrumentWindows): ModeWindowNow[] =>
  i.modes.filter((m) => m.selected && m.allowed);

/**
 * The trade window of a symbol = its scalp/intraday session windows (of the modes it may trade).
 * Swing and position have no window: they may trade whenever the market is open.
 */
export const windowModes = (i: InstrumentWindows): ModeWindowNow[] =>
  i.modes.filter((m) => m.allowed && m.kind === 'window');

export interface SymbolNow {
  key: string;
  emoji: string;
  in_loop: boolean;
  /** ok: inside its trade window · warn: market open, outside the window · off: market closed */
  state: DotState;
  /** ISO end of the open window (the later of scalp/intraday), when inside */
  until: string | null;
  /** ISO start of the next window, when outside */
  next: string | null;
  /** "in window (Scalp + Intraday) until 17:00 · swing (no window): market open" */
  text: string;
}

/** is this symbol inside its trade window now, until / from when */
export function symbolNow(i: InstrumentWindows, now: Date): SymbolNow {
  const win = windowModes(i);
  const open = win.filter((m) => m.open);
  const until = latest(open.map((m) => m.until));
  const next = open.length
    ? null
    : earliest(win.filter((m) => !m.open).map((m) => m.next));
  const state: DotState = open.length ? 'ok' : i.market.open ? 'warn' : 'off';
  const win_ = open.length
    ? `in window (${open.map((m) => MODE_LABEL[m.mode]).join(' + ')}) until ${until ? fmtAt(until, now) : '—'}`
    : next
      ? `${i.market.open ? 'out of window' : 'market closed'} · next window ${fmtAt(next, now)} (in ${fmtIn(Date.parse(next) - now.getTime())})`
      : win.length
        ? 'no window within 4 days'
        : 'no scalp/intraday allowed';
  const swing = i.modes.find((m) => m.mode === 'swing' && m.allowed);
  const swingText = swing
    ? ` · swing (no window): ${swing.open ? 'market open' : 'market closed'}`
    : '';
  return {
    key: i.key,
    emoji: i.emoji,
    in_loop: i.in_loop,
    state,
    until,
    next,
    text: `${win_}${swingText}`,
  };
}

export interface WindowSummary {
  /** ok: a symbol is inside its trade window · warn: markets open, every window shut · off: every market closed */
  state: DotState;
  /** "In trade window · until 19:00" / "Out of trade window · opens 14:00 (in 4 h 44 min)" / "Market closed · window opens Mon 14:00 (…)" */
  headline: string;
  symbols: SymbolNow[];
  /** what the loop itself may do now with its selection (symbols in the loop, modes selected and allowed) */
  loop: string;
}

/** one answer for the header chip and the dialog banner, so the two can never disagree */
export function summarize(tw: TradeWindows, now: Date): WindowSummary {
  const symbols = tw.instruments.map((i) => symbolNow(i, now));
  const inside = symbols.filter((s) => s.state === 'ok');
  const anyOpen = tw.instruments.some((i) => i.market.open);
  const next = earliest(symbols.map((s) => s.next));
  const when = (iso: string | null) =>
    iso
      ? `${fmtAt(iso, now)} (in ${fmtIn(Date.parse(iso) - now.getTime())})`
      : '—';
  const end = latest(inside.map((s) => s.until));
  const headline = inside.length
    ? `In trade window · until ${end ? fmtAt(end, now) : '—'}`
    : anyOpen
      ? `Out of trade window · opens ${when(next)}`
      : `Market closed · window opens ${when(next)}`;

  const loopInst = tw.instruments.filter((i) => i.in_loop);
  const mayNow = loopInst.flatMap((i) =>
    loopModes(i)
      .filter((m) => m.open)
      .map((m) => `${i.key} ${MODE_LABEL[m.mode]}`),
  );
  const selection = loopInst
    .map((i) => {
      const ms = loopModes(i).map((m) => MODE_LABEL[m.mode]);
      return `${i.key} ${ms.length ? ms.join('/') : '(no allowed mode)'}`;
    })
    .join(', ');
  const verdict = mayNow.length
    ? `${tw.loop_enabled ? 'May open trades now' : 'Would be allowed now'}: ${mayNow.join(', ')}.`
    : 'Nothing it runs may open a trade now.';
  return {
    state: inside.length ? 'ok' : anyOpen ? 'warn' : 'off',
    headline,
    symbols,
    loop: `Loop ${tw.loop_enabled ? 'on' : 'off'} · selected: ${selection || 'nothing'}. ${verdict}`,
  };
}
