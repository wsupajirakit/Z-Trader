import CloseIcon from '@mui/icons-material/Close';
import Box from '@mui/material/Box';
import Chip from '@mui/material/Chip';
import Dialog from '@mui/material/Dialog';
import DialogContent from '@mui/material/DialogContent';
import DialogTitle from '@mui/material/DialogTitle';
import IconButton from '@mui/material/IconButton';
import Tooltip from '@mui/material/Tooltip';
import type { ReactNode } from 'react';
import type {
  InstrumentWindows,
  MarketStatus,
  ModeWindowNow,
  TradeWindows,
} from '../../api/types';
import { StatusDot } from '../../components/StatusDot';
import { capsLabel } from '../../theme/theme';
import {
  BKK,
  ET,
  MODE_LABEL,
  bkkRange,
  clockAt,
  etDayToBkk,
  etRange,
  etToBkk,
  fmtAt,
  fmtIn,
  hhmm,
  runs,
  summarize,
  weekdayOf,
} from './tradeWindows';

const HOUR = 3_600_000;

/** colour of each strip character (see InstrumentWindows.strip) */
type SlotKey = 'T' | 'N' | 'F' | 'X' | 'C' | 'O' | 'B' | 'W';
interface SlotStyle {
  bg: string;
  opacity: number;
  label: string;
}
const SLOT: Record<SlotKey, SlotStyle> = {
  T: { bg: 'terminal.up', opacity: 0.85, label: 'May open trades' },
  N: { bg: 'terminal.down', opacity: 0.85, label: 'News blackout' },
  F: { bg: 'warning.main', opacity: 0.75, label: 'Friday cutoff' },
  X: { bg: 'text.disabled', opacity: 0.18, label: 'Outside the window' },
  C: { bg: 'text.disabled', opacity: 0.06, label: 'Market closed' },
  O: { bg: 'info.main', opacity: 0.45, label: 'Market open' },
  B: { bg: 'warning.main', opacity: 0.45, label: 'Daily break' },
  W: { bg: 'text.disabled', opacity: 0.06, label: 'Weekend' },
};
const LEGEND: readonly SlotKey[] = ['T', 'N', 'F', 'X', 'O', 'B', 'C'];
const slotOf = (ch: string): SlotStyle =>
  ch in SLOT ? SLOT[ch as SlotKey] : SLOT.X;

const GRID = '150px minmax(0, 1fr) 250px';

const until = (iso: string, now: Date) =>
  `${fmtAt(iso, now)} (${fmtIn(Date.parse(iso) - now.getTime())})`;

/** "Open · closes Sat 04:55 (3 d 19 h)" / "Weekend · opens Mon 05:05 (1 d 2 h)" */
function marketText(m: MarketStatus, now: Date): string {
  if (m.open) {
    const at = new Date(
      Math.floor(now.getTime() / 60_000) * 60_000 +
        (m.minutes_to_close ?? 0) * 60_000,
    );
    return `Open · closes ${until(at.toISOString(), now)}`;
  }
  const what = m.phase === 'weekend' ? 'Weekend' : 'Daily break';
  return m.next_open_utc
    ? `${what} · opens ${until(m.next_open_utc, now)}`
    : what;
}

/** full trade-window schedule: every symbol and mode now, the next 24 hours, and the rules */
export function TradeWindowsDialog({
  data,
  onClose,
}: {
  data: TradeWindows;
  onClose: () => void;
}) {
  const now = new Date();
  const summary = summarize(data, now);
  const ordered = [...data.instruments].sort(
    (a, b) => Number(b.in_loop) - Number(a.in_loop),
  );

  return (
    <Dialog
      open
      onClose={onClose}
      maxWidth="lg"
      fullWidth
      aria-labelledby="trade-windows-title"
    >
      <DialogTitle
        id="trade-windows-title"
        sx={{ display: 'flex', alignItems: 'center', gap: 1.5, pr: 6 }}
      >
        Trade windows
        <Chip
          size="small"
          variant="outlined"
          color={data.loop_enabled ? 'success' : 'default'}
          label={data.loop_enabled ? 'Loop on' : 'Loop off'}
          sx={capsLabel}
        />
        <IconButton
          aria-label="Close"
          onClick={onClose}
          sx={{ position: 'absolute', right: 8, top: 8 }}
        >
          <CloseIcon fontSize="small" />
        </IconButton>
      </DialogTitle>
      <DialogContent dividers sx={{ display: 'grid', gap: 2 }}>
        <Banner data={data} now={now} summary={summary} />
        <Overview instruments={ordered} now={now} />
        <Legend />
        {ordered.map((inst) => (
          <InstrumentCard key={inst.key} inst={inst} data={data} now={now} />
        ))}
        <Rules data={data} now={now} />
        <Box sx={{ fontSize: 11, color: 'text.secondary' }}>
          Computed by the server with the loop&apos;s own checks (market hours →
          session gate → mode) and refreshed every 30 s. Scalp and intraday
          trade only inside their windows and never in a news blackout or after
          the Friday cutoff; swing trades whenever the market is open; position
          runs once a day. The loop trades a symbol only when it is in the loop,
          and only the modes that are selected and allowed on it. Times in
          Bangkok (BKK) unless marked ET (New York).
        </Box>
      </DialogContent>
    </Dialog>
  );
}

function Banner({
  data,
  now,
  summary,
}: {
  data: TradeWindows;
  now: Date;
  summary: ReturnType<typeof summarize>;
}) {
  const tone =
    summary.state === 'ok'
      ? 'terminal.up'
      : summary.state === 'warn'
        ? 'warning.main'
        : 'text.secondary';
  return (
    <Box
      data-testid="trade-windows-banner"
      sx={{
        border: 1,
        borderColor: tone,
        borderRadius: 1,
        p: 1.5,
        display: 'grid',
        gridTemplateColumns: '1fr auto',
        gap: 2,
        alignItems: 'center',
      }}
    >
      <Box>
        <Box
          sx={{
            display: 'flex',
            alignItems: 'center',
            gap: 1,
            fontWeight: 700,
            fontSize: 15,
            color: tone,
          }}
        >
          <StatusDot
            state={summary.state}
            pulse={summary.state === 'ok' && data.loop_enabled}
          />
          {summary.headline}
        </Box>
        <Box sx={{ fontSize: 12, mt: 0.75, display: 'grid', gap: 0.25 }}>
          {summary.symbols.map((x) => (
            <Box
              key={x.key}
              sx={{ display: 'flex', alignItems: 'center', gap: 0.75 }}
            >
              <StatusDot state={x.state} />
              {x.emoji} <b>{x.key}</b>
              <Box component="span" sx={{ color: 'text.secondary' }}>
                {x.text}
              </Box>
            </Box>
          ))}
        </Box>
        <Box
          sx={{
            fontSize: 12,
            mt: 1,
            color: data.loop_enabled ? 'text.primary' : 'warning.main',
          }}
        >
          {summary.loop}
          {data.loop_enabled ? '' : ' Nothing is traded until you press Start.'}
        </Box>
        <Box sx={{ fontSize: 11, mt: 0.5, color: 'text.secondary' }}>
          Trade window = the scalp/intraday time windows. Swing has no window
          (any time the market is open); position runs once a day.
        </Box>
      </Box>
      <Box
        className="num"
        sx={{
          display: 'grid',
          gridTemplateColumns: 'auto auto',
          columnGap: 1.5,
          fontSize: 12,
          color: 'text.secondary',
        }}
      >
        <span>BKK</span>
        <Box component="span" sx={{ color: 'text.primary', fontWeight: 700 }}>
          {fmtAt(now, now, BKK)}
        </Box>
        <span>NY</span>
        <span>{fmtAt(now, now, ET)}</span>
        <span>LDN</span>
        <span>{fmtAt(now, now, 'Europe/London')}</span>
      </Box>
    </Box>
  );
}

/** what one mode of one symbol does now, in a few words */
function ModeCell({ m, now }: { m: ModeWindowNow; now: Date }) {
  if (!m.allowed)
    return (
      <Box component="span" sx={{ color: 'text.disabled' }}>
        Not allowed
      </Box>
    );
  const run =
    m.kind === 'daily' && m.next_run ? (
      <Box component="span" sx={{ color: 'text.secondary' }}>
        {' '}
        · run {fmtAt(m.next_run, now)}
      </Box>
    ) : null;
  return (
    <Box component="span" sx={{ opacity: m.selected ? 1 : 0.6 }}>
      {m.open ? (
        <Box component="span" sx={{ color: 'terminal.up', fontWeight: 600 }}>
          {m.kind === 'window' ? 'In window' : 'Market open'}
          {m.until ? ` → ${fmtAt(m.until, now)}` : ''}
        </Box>
      ) : (
        <Box component="span">
          {m.next
            ? `${m.kind === 'window' ? 'Window' : 'Opens'} ${fmtAt(m.next, now)}`
            : 'None in 4 days'}
          {m.next ? (
            <Box component="span" sx={{ color: 'text.secondary' }}>
              {' '}
              (in {fmtIn(Date.parse(m.next) - now.getTime())})
            </Box>
          ) : null}
        </Box>
      )}
      {run}
      {m.selected ? null : (
        <Box
          component="span"
          sx={{ display: 'block', fontSize: 10, color: 'text.secondary' }}
        >
          not selected
        </Box>
      )}
    </Box>
  );
}

/** every symbol × every mode, now — the times at a glance */
function Overview({
  instruments,
  now,
}: {
  instruments: InstrumentWindows[];
  now: Date;
}) {
  const modes = instruments[0]?.modes.map((m) => m.mode) ?? [];
  const cell = {
    py: 0.75,
    px: 1,
    borderBottom: 1,
    borderColor: 'divider',
    verticalAlign: 'top',
  };
  return (
    <Box
      component="table"
      data-testid="trade-windows-overview"
      sx={{
        width: '100%',
        borderCollapse: 'collapse',
        fontSize: 12,
        '& th': {
          ...cell,
          ...capsLabel,
          textAlign: 'left',
          color: 'text.secondary',
          fontSize: 10.5,
        },
        '& td': cell,
      }}
    >
      <thead>
        <tr>
          <th>Symbol</th>
          <th>Market</th>
          {modes.map((m) => (
            <th key={m}>
              {MODE_LABEL[m]}
              {m === 'swing'
                ? ' (no window)'
                : m === 'position'
                  ? ' (daily)'
                  : ' window'}
            </th>
          ))}
        </tr>
      </thead>
      <tbody>
        {instruments.map((i) => (
          <tr key={i.key}>
            <td>
              <Box sx={{ display: 'flex', alignItems: 'center', gap: 0.75 }}>
                {i.emoji} <b>{i.key}</b>
              </Box>
              <Box
                sx={{
                  fontSize: 10,
                  color: i.in_loop ? 'primary.main' : 'text.secondary',
                  ...capsLabel,
                }}
              >
                {i.in_loop ? 'In loop' : 'Not in loop'}
              </Box>
            </td>
            <td>
              <Box sx={{ display: 'flex', alignItems: 'center', gap: 0.75 }}>
                <StatusDot
                  state={
                    i.market.open
                      ? 'ok'
                      : i.market.phase === 'weekend'
                        ? 'off'
                        : 'warn'
                  }
                />
                {marketText(i.market, now)}
              </Box>
            </td>
            {i.modes.map((m) => (
              <td key={m.mode}>
                <ModeCell m={m} now={now} />
              </td>
            ))}
          </tr>
        ))}
      </tbody>
    </Box>
  );
}

function Legend() {
  return (
    <Box
      sx={{
        display: 'flex',
        flexWrap: 'wrap',
        gap: 2,
        fontSize: 11,
        color: 'text.secondary',
      }}
    >
      {LEGEND.map((k) => (
        <Box key={k} sx={{ display: 'flex', alignItems: 'center', gap: 0.75 }}>
          <Box
            sx={{
              width: 14,
              height: 8,
              borderRadius: 0.5,
              bgcolor: SLOT[k].bg,
              opacity: Math.max(SLOT[k].opacity, 0.25),
            }}
          />
          {SLOT[k].label}
        </Box>
      ))}
      <Box sx={{ display: 'flex', alignItems: 'center', gap: 0.75 }}>
        <Box sx={{ width: 2, height: 10, bgcolor: 'primary.main' }} />
        Now
      </Box>
      <Box sx={{ display: 'flex', alignItems: 'center', gap: 0.75 }}>
        <Box
          sx={{
            width: 7,
            height: 7,
            transform: 'rotate(45deg)',
            bgcolor: 'info.main',
          }}
        />
        Daily position run
      </Box>
    </Box>
  );
}

function InstrumentCard({
  inst,
  data,
  now,
}: {
  inst: InstrumentWindows;
  data: TradeWindows;
  now: Date;
}) {
  const from = Date.parse(data.from);
  const span = data.slots * data.step_min * 60_000;
  const nowPct = Math.min(
    100,
    Math.max(0, ((now.getTime() - from) / span) * 100),
  );
  const m = inst.market;
  const mText = marketText(m, now);

  return (
    <Box
      data-testid={`trade-windows-${inst.key}`}
      sx={{
        border: 1,
        borderColor: inst.in_loop ? 'primary.main' : 'divider',
        borderRadius: 1,
        p: 1.5,
      }}
    >
      <Box sx={{ display: 'flex', alignItems: 'center', gap: 1, mb: 1 }}>
        <Box sx={{ fontSize: 18 }}>{inst.emoji}</Box>
        <Box sx={{ fontWeight: 700 }}>{inst.key}</Box>
        <Box sx={{ color: 'text.secondary', fontSize: 12 }}>{inst.name}</Box>
        <Chip
          size="small"
          variant="outlined"
          color={inst.in_loop ? 'primary' : 'default'}
          label={inst.in_loop ? 'In loop' : 'Not in loop'}
          sx={{ ...capsLabel, fontSize: 10, ml: 0.5 }}
        />
        <Box sx={{ flex: 1 }} />
        <Tooltip title={m.reason}>
          <Box
            sx={{
              display: 'flex',
              alignItems: 'center',
              gap: 0.75,
              fontSize: 12,
            }}
          >
            <StatusDot
              state={m.open ? 'ok' : m.phase === 'weekend' ? 'off' : 'warn'}
            />
            {mText}
          </Box>
        </Tooltip>
      </Box>

      <Ticks from={from} now={now} />
      <Row label="Market" strip={inst.strip.market} nowPct={nowPct}>
        <Box sx={{ color: 'text.secondary' }}>{mText}</Box>
      </Row>
      {inst.modes.map((mode) =>
        mode.allowed ? (
          <Row
            key={mode.mode}
            label={MODE_LABEL[mode.mode]}
            tag={mode.selected ? null : 'not selected'}
            dim={!mode.selected}
            strip={inst.strip.modes[mode.mode] ?? ''}
            nowPct={nowPct}
            runAt={
              mode.next_run && Date.parse(mode.next_run) < from + span
                ? ((Date.parse(mode.next_run) - from) / span) * 100
                : null
            }
          >
            <ModeStatus mode={mode} now={now} />
          </Row>
        ) : (
          <Row
            key={mode.mode}
            label={MODE_LABEL[mode.mode]}
            tag="not allowed"
            dim
            strip=""
            nowPct={nowPct}
          >
            <Box sx={{ color: 'text.secondary' }}>
              Not traded on {inst.key}: the minimum lot already risks more than
              the budget at {MODE_LABEL[mode.mode].toLowerCase()} stop sizes
            </Box>
          </Row>
        ),
      )}
    </Box>
  );
}

/** hour marks every 3 hours: Bangkok on top, New York below; the weekday only where the day changes */
function Ticks({ from, now }: { from: number; now: Date }) {
  const ticks = Array.from({ length: 8 }, (_, i) => i * 3);
  // the weekday instead of 00:00, so the day change is visible
  const label = (t: Date, tz: string) => {
    const hm = clockAt(t, tz);
    return hm === '00:00' ? weekdayOf(t, tz) : hm;
  };
  return (
    <Box sx={{ display: 'grid', gridTemplateColumns: GRID, gap: 1.5, mb: 0.5 }}>
      <Box sx={{ fontSize: 10, color: 'text.secondary', lineHeight: 1.25 }}>
        BKK
        <br />
        ET
      </Box>
      <Box sx={{ position: 'relative', height: 26 }}>
        {ticks.map((h) => {
          const t = new Date(from + h * HOUR);
          return (
            <Box
              key={h}
              className="num"
              sx={{
                position: 'absolute',
                left: `${(h / 24) * 100}%`,
                transform: h === 0 ? 'none' : 'translateX(-50%)',
                fontSize: 10,
                lineHeight: 1.25,
                color: 'text.secondary',
                textAlign: h === 0 ? 'left' : 'center',
                whiteSpace: 'nowrap',
              }}
            >
              <Box component="span" sx={{ color: 'text.primary' }}>
                {label(t, BKK)}
              </Box>
              <br />
              {label(t, ET)}
            </Box>
          );
        })}
      </Box>
      <Box sx={{ fontSize: 10, color: 'text.secondary', alignSelf: 'end' }}>
        next 24 h from {fmtAt(new Date(from), now)}
      </Box>
    </Box>
  );
}

function Row({
  label,
  tag = null,
  dim = false,
  strip,
  nowPct,
  runAt,
  children,
}: {
  label: string;
  tag?: string | null;
  dim?: boolean;
  strip: string;
  nowPct: number;
  runAt?: number | null;
  children: ReactNode;
}) {
  const n = strip.length || 1;
  return (
    <Box
      sx={{
        display: 'grid',
        gridTemplateColumns: GRID,
        gap: 1.5,
        alignItems: 'center',
        minHeight: 28,
        opacity: dim ? 0.6 : 1,
      }}
    >
      <Box sx={{ fontSize: 12, fontWeight: 600 }}>
        {label}
        {tag ? (
          <Box
            component="span"
            sx={{
              ...capsLabel,
              ml: 0.75,
              fontSize: 9.5,
              fontWeight: 500,
              color: 'text.secondary',
            }}
          >
            {tag}
          </Box>
        ) : null}
      </Box>
      <Box
        role="img"
        aria-label={`${label} next 24 hours`}
        sx={{
          position: 'relative',
          height: 14,
          borderRadius: 0.75,
          overflow: 'hidden',
          bgcolor: 'action.hover',
          ...(strip
            ? {}
            : {
                backgroundImage:
                  'repeating-linear-gradient(135deg, transparent 0 6px, rgba(128,128,128,0.18) 6px 8px)',
              }),
        }}
      >
        {runs(strip).map((r) => {
          const s = slotOf(r.ch);
          return (
            <Box
              key={r.start}
              title={s.label}
              sx={{
                position: 'absolute',
                top: 0,
                bottom: 0,
                left: `${(r.start / n) * 100}%`,
                width: `${(r.len / n) * 100}%`,
                bgcolor: s.bg,
                opacity: s.opacity,
              }}
            />
          );
        })}
        {runAt != null ? (
          <Box
            title="Daily position run"
            sx={{
              position: 'absolute',
              top: 3,
              left: `${runAt}%`,
              width: 8,
              height: 8,
              transform: 'translateX(-50%) rotate(45deg)',
              bgcolor: 'info.main',
              border: 1,
              borderColor: 'background.paper',
            }}
          />
        ) : null}
        <Box
          sx={{
            position: 'absolute',
            top: 0,
            bottom: 0,
            left: `${nowPct}%`,
            width: 2,
            bgcolor: 'primary.main',
          }}
        />
      </Box>
      <Box sx={{ fontSize: 11.5, minWidth: 0 }}>{children}</Box>
    </Box>
  );
}

function ModeStatus({ mode, now }: { mode: ModeWindowNow; now: Date }) {
  const run =
    mode.kind === 'daily' && mode.next_run
      ? ` · run ${fmtAt(mode.next_run, now)}`
      : '';
  if (mode.open) {
    return (
      <Box sx={{ color: 'terminal.up', fontWeight: 600 }}>
        {mode.kind === 'window' ? 'In window' : 'Market open (no window)'}
        {mode.until ? ` · until ${until(mode.until, now)}` : ''}
        {run}
      </Box>
    );
  }
  return (
    <Tooltip title={mode.reason ?? ''}>
      <Box sx={{ overflow: 'hidden' }}>
        <Box sx={{ color: 'text.primary' }}>
          {mode.next
            ? `${mode.kind === 'window' ? 'Next window' : 'Opens'} ${until(mode.next, now)}`
            : 'Not within 4 days'}
          {run}
        </Box>
        <Box
          sx={{
            color: 'text.secondary',
            fontSize: 10.5,
            whiteSpace: 'nowrap',
            textOverflow: 'ellipsis',
            overflow: 'hidden',
          }}
        >
          {mode.reason}
        </Box>
      </Box>
    </Tooltip>
  );
}

/** Bangkok time on top, New York below in small grey */
function Two({ bkk, et }: { bkk: ReactNode; et: ReactNode }) {
  return (
    <>
      <Box sx={{ fontWeight: 600 }}>{bkk}</Box>
      <Box sx={{ fontSize: 10.5, color: 'text.secondary' }}>{et}</Box>
    </>
  );
}

/** the trade schedule in Bangkok time (New York times below), one row per symbol */
function Rules({ data, now }: { data: TradeWindows; now: Date }) {
  const cell = { py: 0.75, px: 1, borderBottom: 1, borderColor: 'divider' };
  const summer = etToBkk(0, now) === '11:00'; // New York on daylight time
  return (
    <Box data-testid="trade-schedule-bkk">
      <Box sx={{ ...capsLabel, fontSize: 11, color: 'text.secondary', mb: 1 }}>
        Trade schedule — Bangkok time
      </Box>
      <Box
        component="table"
        sx={{
          width: '100%',
          borderCollapse: 'collapse',
          fontSize: 12,
          '& th': {
            ...cell,
            textAlign: 'left',
            color: 'text.secondary',
            fontWeight: 600,
            fontSize: 11,
          },
          '& td': { ...cell, verticalAlign: 'top' },
        }}
      >
        <thead>
          <tr>
            <th>Symbol</th>
            <th>Market open</th>
            <th>Scalp window</th>
            <th>Intraday sessions</th>
            <th>No new trades (news)</th>
            <th>Friday cutoff</th>
            <th>Swing</th>
            <th>Position</th>
          </tr>
        </thead>
        <tbody>
          {data.instruments.map((i) => {
            const allowed = (m: string) =>
              i.modes.find((x) => x.mode === m)?.allowed ?? false;
            const pos = i.modes.find((m) => m.mode === 'position');
            const na = (
              <Box component="span" sx={{ color: 'text.disabled' }}>
                Not allowed
              </Box>
            );
            return (
              <tr key={i.key}>
                <td>
                  {i.emoji} <b>{i.key}</b>
                </td>
                <td>
                  <Two
                    bkk={`${etDayToBkk(0, i.hours.open_et, now)} → ${etDayToBkk(5, i.hours.close_et, now)}`}
                    et={`Sun ${hhmm(i.hours.open_et)} → Fri ${hhmm(i.hours.close_et)} ET`}
                  />
                  <Box sx={{ fontSize: 10.5, color: 'text.secondary' }}>
                    {i.hours.daily_break_et
                      ? `daily break ${bkkRange(i.hours.daily_break_et, now)}`
                      : 'no daily break'}
                  </Box>
                </td>
                <td>
                  {allowed('scalp') ? (
                    <Two
                      bkk={i.session.scalp
                        .map((w) => bkkRange(w, now))
                        .join(' / ')}
                      et={i.session.scalp.map((w) => etRange(w)).join(' / ')}
                    />
                  ) : (
                    na
                  )}
                </td>
                <td>
                  {!allowed('intraday') ? (
                    na
                  ) : i.session.intraday_sessions?.length ? (
                    // the sessions picked for the loop, each with the stretch of the day it trades
                    i.session.intraday_sessions.map((x) => (
                      <Two
                        key={`${x.key}-${x.from}`}
                        bkk={`${bkkRange([x.from, x.to], now)} ${x.name}`}
                        et={etRange([x.from, x.to])}
                      />
                    ))
                  ) : (
                    <Two
                      bkk={bkkRange(i.session.intraday, now)}
                      et={etRange(i.session.intraday)}
                    />
                  )}
                </td>
                <td>
                  {i.session.blackouts.map((b) => (
                    <Two
                      key={b.from}
                      bkk={bkkRange([b.from, b.to], now)}
                      et={etRange([b.from, b.to])}
                    />
                  ))}
                </td>
                <td>
                  {i.session.friday_cutoff != null ? (
                    <Two
                      bkk={`${etDayToBkk(5, i.session.friday_cutoff, now)} →`}
                      et={`Fri ${hhmm(i.session.friday_cutoff)} ET, scalp/intraday`}
                    />
                  ) : (
                    '—'
                  )}
                </td>
                <td>
                  {allowed('swing') ? (
                    <Two bkk="Any time open" et="no window, 1-hour bars" />
                  ) : (
                    na
                  )}
                </td>
                <td>
                  {!allowed('position') ? (
                    na
                  ) : pos?.run_utc_hours?.length ? (
                    <Two
                      bkk={`Daily ${pos.run_utc_hours.map((h) => `${String((h + 7) % 24).padStart(2, '0')}:10`).join(', ')}`}
                      et={`${pos.run_utc_hours.map((h) => `${String(h).padStart(2, '0')}:10`).join(', ')} UTC, if the market is open`}
                    />
                  ) : (
                    '—'
                  )}
                </td>
              </tr>
            );
          })}
        </tbody>
      </Box>
      <Box sx={{ fontSize: 11, color: 'text.secondary', mt: 1 }}>
        {summer
          ? 'New York is on daylight time now. From the first Sunday of November every Bangkok time above is 1 hour later.'
          : 'New York is on standard time now. From the second Sunday of March to the first Sunday of November (US daylight time) every Bangkok time above is 1 hour earlier.'}
      </Box>
    </Box>
  );
}
