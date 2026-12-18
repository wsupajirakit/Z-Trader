import Box from '@mui/material/Box';
import Tooltip from '@mui/material/Tooltip';
import type { ReactNode } from 'react';
import type {
  LedgerResponse,
  LedgerStatGroup,
  LedgerStats,
} from '../../api/types';
import { fmtUsd } from '../../lib/pnl';
import { capsLabel } from '../../theme/theme';
import { holdText, luckText, oneBetText, symbolLabel } from './tradeStatsText';

const UP = 'terminal.up';
const DOWN = 'terminal.down';
const tone = (n: number | null | undefined) =>
  n == null || n === 0 ? 'text.primary' : n > 0 ? UP : DOWN;

const pct = (n: number | null) => (n == null ? '—' : `${n}%`);

const label = {
  ...capsLabel,
  fontSize: 10,
  color: 'text.secondary',
} as const;

/** the running net result after each close, from 0; one line, the zero line dashed */
function Curve({ points }: { points: LedgerStats['curve'] }) {
  const values = [0, ...points.map((p) => p.v)];
  const W = 400;
  const H = 96;
  const pad = 6;
  const lo = Math.min(...values);
  const hi = Math.max(...values);
  const span = hi - lo || 1;
  const x = (i: number) => (i / Math.max(1, values.length - 1)) * W;
  const y = (v: number) => pad + (1 - (v - lo) / span) * (H - 2 * pad);
  const last = values[values.length - 1] ?? 0;
  const line = values
    .map((v, i) => `${i ? 'L' : 'M'}${x(i).toFixed(1)},${y(v).toFixed(1)}`)
    .join(' ');
  const area = `${line} L${W},${y(0).toFixed(1)} L0,${y(0).toFixed(1)} Z`;
  const color = last >= 0 ? UP : DOWN;
  return (
    <Box>
      <Box
        component="svg"
        role="img"
        aria-label={`Running net result after each closed trade: from $0 to ${fmtUsd(last)}, lowest ${fmtUsd(lo)}, highest ${fmtUsd(hi)}`}
        viewBox={`0 0 ${W} ${H}`}
        preserveAspectRatio="none"
        sx={{ display: 'block', width: '100%', height: 96, color }}
      >
        <path d={area} fill="currentColor" opacity={0.12} />
        <line
          x1={0}
          x2={W}
          y1={y(0)}
          y2={y(0)}
          stroke="currentColor"
          strokeOpacity={0.35}
          strokeDasharray="4 4"
          vectorEffect="non-scaling-stroke"
        />
        <path
          d={line}
          fill="none"
          stroke="currentColor"
          strokeWidth={1.75}
          strokeLinejoin="round"
          vectorEffect="non-scaling-stroke"
        />
      </Box>
      <Box
        className="num"
        sx={{
          display: 'flex',
          justifyContent: 'space-between',
          fontSize: 10,
          color: 'text.secondary',
          mt: 0.25,
        }}
      >
        <span>start $0</span>
        <span>low {fmtUsd(lo)}</span>
        <span>high {fmtUsd(hi)}</span>
      </Box>
    </Box>
  );
}

/** wins, even and losses as one bar */
function WinBar({ stats }: { stats: LedgerStats }) {
  const n = stats.closed || 1;
  const part = (k: number) => `${(k / n) * 100}%`;
  return (
    <Box
      role="img"
      aria-label={`${stats.wins} won, ${stats.breakeven} even, ${stats.losses} lost`}
      sx={{
        display: 'flex',
        height: 8,
        borderRadius: 4,
        overflow: 'hidden',
        bgcolor: 'action.hover',
      }}
    >
      <Box sx={{ width: part(stats.wins), bgcolor: UP }} />
      <Box sx={{ width: part(stats.breakeven), bgcolor: 'text.disabled' }} />
      <Box sx={{ width: part(stats.losses), bgcolor: DOWN }} />
    </Box>
  );
}

function Tile({
  name,
  value,
  color = 'text.primary',
  sub,
  help,
}: {
  name: string;
  value: ReactNode;
  color?: string;
  sub?: ReactNode;
  help: string;
}) {
  return (
    <Tooltip title={help} placement="top" enterDelay={400}>
      <Box
        role="group"
        aria-label={name}
        sx={{
          border: 1,
          borderColor: 'divider',
          borderRadius: 1,
          bgcolor: 'background.paper',
          px: 1.25,
          py: 0.75,
          minWidth: 0,
        }}
      >
        <Box sx={label}>{name}</Box>
        <Box
          className="num"
          sx={{ fontSize: 18, fontWeight: 700, lineHeight: 1.35, color }}
        >
          {value}
        </Box>
        <Box
          className="num"
          sx={{ fontSize: 10.5, color: 'text.secondary', minHeight: 14 }}
        >
          {sub ?? ' '}
        </Box>
      </Box>
    </Tooltip>
  );
}

/** one split of the trades: who, how many, the share won as a bar, the net result */
function Split({
  title,
  groups,
  name = (k) => k,
}: {
  title: string;
  groups: readonly LedgerStatGroup[];
  name?: (key: string) => string;
}) {
  return (
    <Box
      role="group"
      aria-label={title}
      sx={{
        border: 1,
        borderColor: 'divider',
        borderRadius: 1,
        bgcolor: 'background.paper',
        px: 1.25,
        py: 0.75,
        minWidth: 0,
      }}
    >
      <Box sx={{ ...label, mb: 0.5 }}>{title}</Box>
      {groups.length ? (
        <Box
          sx={{
            display: 'grid',
            gridTemplateColumns: 'minmax(56px, auto) auto 1fr auto',
            columnGap: 1.25,
            rowGap: 0.5,
            alignItems: 'center',
            fontSize: 12,
          }}
        >
          {groups.map((g) => (
            <Box key={g.key} sx={{ display: 'contents' }}>
              <Box sx={{ fontWeight: 600 }}>{name(g.key)}</Box>
              <Box className="num" sx={{ color: 'text.secondary' }}>
                {g.closed}
              </Box>
              <Tooltip
                title={`${g.wins} won, ${g.losses} lost, ${g.closed - g.wins - g.losses} even`}
              >
                <Box
                  sx={{ display: 'flex', alignItems: 'center', gap: 0.75 }}
                  aria-label={`${name(g.key)}: ${pct(g.win_rate)} won`}
                >
                  <Box
                    sx={{
                      flex: 1,
                      minWidth: 30,
                      height: 6,
                      borderRadius: 3,
                      bgcolor: 'action.hover',
                      overflow: 'hidden',
                    }}
                  >
                    <Box
                      sx={{
                        width: `${g.win_rate ?? 0}%`,
                        height: '100%',
                        bgcolor: UP,
                      }}
                    />
                  </Box>
                  <Box
                    className="num"
                    sx={{
                      width: 38,
                      textAlign: 'right',
                      color: 'text.secondary',
                    }}
                  >
                    {pct(g.win_rate)}
                  </Box>
                </Box>
              </Tooltip>
              <Box
                className="num"
                sx={{
                  fontWeight: 600,
                  color: tone(g.net_usd),
                  textAlign: 'right',
                }}
              >
                {fmtUsd(g.net_usd)}
              </Box>
            </Box>
          ))}
        </Box>
      ) : (
        <Box sx={{ fontSize: 12, color: 'text.secondary' }}>
          No closed trade
        </Box>
      )}
    </Box>
  );
}

const MODE: Record<string, string> = {
  none: 'No mode',
  scalp: 'Scalp',
  intraday: 'Intraday',
  swing: 'Swing',
  position: 'Position',
};
const REASON: Record<string, string> = {
  TP: 'Take-profit',
  SL: 'Stop-loss',
  MANUAL: 'Manual',
  TIME: 'Time exit',
  REVIEW: 'Review',
  unknown: 'Not known',
};

/**
 * The totals of the trade log, as a panel: the net result, how many won and lost, the shape of the
 * result (profit factor, average win and loss, the dip, the runs, how long a trade is held, the
 * costs) and the same split by instrument, side, mode and what closed the trade. All of it is of
 * the days and instruments picked in the log, for every trade of them and not one page. The line on
 * top (running, closed and won, cancelled orders) is there with or without the figures, which an
 * older server does not send.
 */
export function TradeStats({
  summary,
  stats,
  scope,
  refreshing = false,
}: {
  summary: LedgerResponse['summary'];
  stats?: LedgerStats | undefined;
  /** what the figures are of, in words: "All days · every instrument" */
  scope: string;
  /** another range or pick is on its way: what is shown is still the last one */
  refreshing?: boolean;
}) {
  const s = stats;
  const infinite = s != null && s.profit_factor == null && s.wins > 0;
  const luck = s?.luck ? luckText(s.luck, s.closed) : null;
  const oneBet = s ? oneBetText(s.one_bet, s.closed) : null;
  const costs = s ? s.commission_usd + s.swap_usd : 0;
  return (
    <Box
      aria-busy={refreshing}
      sx={{
        opacity: refreshing ? 0.6 : 1,
        transition: 'opacity 120ms',
      }}
    >
      <Box
        sx={{
          ...capsLabel,
          fontSize: 10,
          display: 'flex',
          flexWrap: 'wrap',
          columnGap: 2,
          alignItems: 'baseline',
        }}
      >
        <span>{summary.open} running</span>
        {s ? (
          <span aria-label="Closed trades">
            {s.closed} closed ·{' '}
            <Box component="span" sx={{ color: UP }}>
              {s.wins} won
            </Box>{' '}
            ·{' '}
            <Box component="span" sx={{ color: DOWN }}>
              {s.losses} lost
            </Box>
            {s.breakeven ? ` · ${s.breakeven} even` : ''}
            {s.closed ? ` (${pct(s.win_rate)} won)` : ''}
          </span>
        ) : (
          <span>
            {summary.closed} closed · {summary.wins} won
            {summary.closed
              ? ` (${Math.round((summary.wins / summary.closed) * 100)}%)`
              : ''}
          </span>
        )}
        {summary.cancelled ? (
          <Tooltip title="Waiting orders the bot cancelled before they filled: no position was opened, so they are in none of the other figures">
            <span>{summary.cancelled} cancelled before filling</span>
          </Tooltip>
        ) : null}
        <Box sx={{ flex: 1 }} />
        {s ? null : (
          <span>
            Net{' '}
            <Box
              component="span"
              className="num"
              sx={{
                color: tone(summary.net_usd),
                fontSize: 13,
                fontWeight: 700,
              }}
            >
              {fmtUsd(summary.net_usd)}
            </Box>
          </span>
        )}
        <Box
          component="span"
          sx={{
            textTransform: 'none',
            letterSpacing: 0,
            color: 'text.secondary',
          }}
        >
          {scope}
        </Box>
      </Box>

      {s ? (
        <Box sx={{ display: 'grid', rowGap: 1.5, mt: 1 }}>
          <Box sx={{ display: 'flex', flexWrap: 'wrap', gap: 2.5 }}>
            <Box
              role="group"
              aria-label="Net result"
              sx={{ flex: '1 1 210px' }}
            >
              <Box sx={label}>Net result</Box>
              <Box
                className="num"
                sx={{
                  fontSize: 34,
                  fontWeight: 700,
                  lineHeight: 1.15,
                  color: tone(s.net_usd),
                }}
              >
                {fmtUsd(s.net_usd)}
              </Box>
              <Box
                className="num"
                sx={{ fontSize: 11, color: 'text.secondary', mt: 0.25 }}
              >
                gross {fmtUsd(s.gross_usd)} · fees {fmtUsd(costs)}
              </Box>
            </Box>
            <Box role="group" aria-label="Win rate" sx={{ flex: '1 1 210px' }}>
              <Box sx={label}>Win rate</Box>
              <Box
                className="num"
                sx={{ fontSize: 34, fontWeight: 700, lineHeight: 1.15 }}
              >
                {pct(s.win_rate)}
              </Box>
              <Box sx={{ my: 0.75 }}>
                <WinBar stats={s} />
              </Box>
              <Box className="num" sx={{ fontSize: 11 }}>
                <Box component="span" sx={{ color: UP }}>
                  {s.wins} won
                </Box>
                {' · '}
                <Box component="span" sx={{ color: DOWN }}>
                  {s.losses} lost
                </Box>
                {s.breakeven ? (
                  <Box component="span" sx={{ color: 'text.secondary' }}>
                    {' · '}
                    {s.breakeven} even
                  </Box>
                ) : null}
              </Box>
            </Box>
            {s.closed ? (
              <Box sx={{ flex: '2 1 320px', minWidth: 0 }}>
                <Box sx={label}>Net result after each closed trade</Box>
                <Curve points={s.curve} />
              </Box>
            ) : null}
          </Box>

          {s.closed ? (
            <>
              {luck ? (
                <Box
                  role="note"
                  aria-label="More than luck?"
                  sx={{
                    borderLeft: 3,
                    borderColor:
                      luck.tone === 'good'
                        ? UP
                        : luck.tone === 'wait'
                          ? 'warning.main'
                          : 'divider',
                    pl: 1.25,
                    py: 0.25,
                    fontSize: 12,
                  }}
                >
                  <Box sx={label}>More than luck?</Box>
                  <Box>{luck.text}</Box>
                  {oneBet ? <Box sx={{ mt: 0.25 }}>{oneBet}</Box> : null}
                  <Box sx={{ color: 'text.secondary', fontSize: 11 }}>
                    A t-test of the net result of each opening day against zero
                    {s.luck?.t != null ? ` (t ${s.luck.t.toFixed(2)})` : ''}. By
                    day, because the trades of one day rise and fall together.
                  </Box>
                </Box>
              ) : null}
              <Box
                sx={{
                  display: 'grid',
                  gridTemplateColumns: 'repeat(auto-fill, minmax(150px, 1fr))',
                  gap: 1,
                }}
              >
                <Tile
                  name="Profit factor"
                  value={
                    infinite
                      ? '∞'
                      : s.profit_factor == null
                        ? '—'
                        : s.profit_factor.toFixed(2)
                  }
                  color={
                    infinite
                      ? UP
                      : s.profit_factor == null
                        ? 'text.primary'
                        : s.profit_factor >= 1
                          ? UP
                          : DOWN
                  }
                  sub={`${fmtUsd(s.profit_usd)} / ${fmtUsd(s.loss_usd)}`}
                  help="What the winning trades made divided by what the losing trades lost. Above 1 the log is in profit; ∞ = no losing trade yet."
                />
                <Tile
                  name="Average win"
                  value={s.avg_win_usd == null ? '—' : fmtUsd(s.avg_win_usd)}
                  color={UP}
                  sub={`${s.wins} trades`}
                  help="The mean net result of a winning trade."
                />
                <Tile
                  name="Average loss"
                  value={s.avg_loss_usd == null ? '—' : fmtUsd(s.avg_loss_usd)}
                  color={DOWN}
                  sub={`${s.losses} trades`}
                  help="The mean net result of a losing trade."
                />
                <Tile
                  name="Payoff"
                  value={s.payoff == null ? '—' : `${s.payoff.toFixed(2)} : 1`}
                  color={
                    s.payoff == null
                      ? 'text.primary'
                      : s.payoff >= 1
                        ? UP
                        : DOWN
                  }
                  sub="average win / average loss"
                  help="The average win against the average loss. With a win rate under half, a payoff above 1 is what keeps the log in profit."
                />
                <Tile
                  name="Per trade"
                  value={
                    s.expectancy_usd == null ? '—' : fmtUsd(s.expectancy_usd)
                  }
                  color={tone(s.expectancy_usd)}
                  sub="net result, every closed trade"
                  help="The net result divided by the number of closed trades: what one trade made on average, wins and losses together."
                />
                <Tile
                  name="Best trade"
                  value={s.best_usd == null ? '—' : fmtUsd(s.best_usd)}
                  color={tone(s.best_usd)}
                  help="The best net result of one closed trade."
                />
                <Tile
                  name="Worst trade"
                  value={s.worst_usd == null ? '—' : fmtUsd(s.worst_usd)}
                  color={tone(s.worst_usd)}
                  help="The worst net result of one closed trade."
                />
                <Tile
                  name="Deepest dip"
                  value={
                    s.max_drawdown_usd ? fmtUsd(-s.max_drawdown_usd) : '$0.00'
                  }
                  color={s.max_drawdown_usd ? DOWN : 'text.primary'}
                  sub="from the peak, in close order"
                  help="The biggest fall of the running net result from its highest point so far (the start counts as a peak of $0)."
                />
                <Tile
                  name="Held"
                  value={holdText(s.avg_hold_min)}
                  sub={`median ${holdText(s.median_hold_min)}`}
                  help="How long a closed trade was open, from its fill to its close: the average, and the median under it."
                />
                <Tile
                  name="Longest wins"
                  value={s.max_win_streak}
                  color={s.max_win_streak ? UP : 'text.primary'}
                  sub="trades in a row"
                  help="The most winning trades closed one after another (a trade that broke even ends a run)."
                />
                <Tile
                  name="Longest losses"
                  value={s.max_loss_streak}
                  color={s.max_loss_streak ? DOWN : 'text.primary'}
                  sub="trades in a row"
                  help="The most losing trades closed one after another (a trade that broke even ends a run)."
                />
                <Tile
                  name="Now"
                  value={
                    s.current_streak
                      ? `${s.current_streak.n} ${s.current_streak.kind === 'win' ? 'won' : 'lost'}`
                      : '—'
                  }
                  color={
                    s.current_streak
                      ? s.current_streak.kind === 'win'
                        ? UP
                        : DOWN
                      : 'text.primary'
                  }
                  sub="in a row, latest close"
                  help="The run the log ends on: how many trades in a row, up to the latest close, won or lost."
                />
                <Tile
                  name="Lots traded"
                  value={s.lots.toLocaleString('en-US', {
                    maximumFractionDigits: 2,
                  })}
                  sub={`${s.closed} closed trades`}
                  help="The lots of the closed trades added up (the lots each was opened with)."
                />
                <Tile
                  name="Fees"
                  value={fmtUsd(costs)}
                  color={tone(costs)}
                  sub={`commission ${fmtUsd(s.commission_usd)} · swap ${fmtUsd(s.swap_usd)}`}
                  help="Commission and swap of the closed trades, as the broker booked them. They are inside every net result above."
                />
              </Box>

              <Box
                sx={{
                  display: 'grid',
                  gridTemplateColumns: 'repeat(auto-fill, minmax(260px, 1fr))',
                  gap: 1,
                }}
              >
                <Split
                  title="By symbol"
                  groups={s.by_symbol}
                  name={symbolLabel}
                />
                <Split title="By side" groups={s.by_side} />
                <Split
                  title="By mode"
                  groups={s.by_mode}
                  name={(k) => MODE[k] ?? k}
                />
                <Split
                  title="By how it closed"
                  groups={s.by_reason}
                  name={(k) => REASON[k] ?? k}
                />
              </Box>
            </>
          ) : (
            <Box sx={{ fontSize: 12, color: 'text.secondary' }}>
              No closed trade in these days and instruments
            </Box>
          )}
        </Box>
      ) : null}
    </Box>
  );
}
