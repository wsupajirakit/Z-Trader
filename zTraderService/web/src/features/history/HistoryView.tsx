import Box from '@mui/material/Box';
import ToggleButton from '@mui/material/ToggleButton';
import ToggleButtonGroup from '@mui/material/ToggleButtonGroup';
import Tooltip from '@mui/material/Tooltip';
import { LineChart } from '@mui/x-charts/LineChart';
import { useQuery } from '@tanstack/react-query';
import { useId, useMemo, useState } from 'react';
import type { TradeAgg, TradeRow } from '../../api/types';
import { DataTable, type Column } from '../../components/DataTable';
import { DateRange } from '../../components/DateRange';
import { Fold } from '../../components/Fold';
import { RouterMuiLink } from '../../components/RouterMuiLink';
import { archiveParams } from '../archive/archiveSearch';
import { Stat } from '../../components/Panel';
import { ErrorState, LoadingState } from '../../components/States';
import { historyQuery } from '../../data/queries';
import { useInstruments } from '../../data/useInstruments';
import { NO_RANGE, inDayRange, type DayRange } from '../../lib/dayRange';
import { closedShort, fmtP, money } from '../../lib/format';
import {
  terminalStore,
  useTableRows,
  useTerminalPrefs,
} from '../../shell/terminalStore';
import { capsLabel } from '../../theme/theme';
import { EXIT } from './exitKinds';
import { holdText, sumRows } from './historyRows';

/** every instrument together */
const ALL = 'ALL';

/** trades · share in profit · net */
const aggText = (a: TradeAgg) =>
  `${String(a.trades)} · ${a.trades ? ((a.wins / a.trades) * 100).toFixed(0) : '0'}% · ${money(a.net_usd)}`;

function AggRow({ label, a }: { label: string; a: TradeAgg }) {
  return (
    <Stat
      label={label}
      value={aggText(a)}
      tone={a.net_usd >= 0 ? 'up' : 'down'}
    />
  );
}

/**
 * Closed trades of the last 30 days, every instrument: sums, cumulative P&L chart, table. One
 * instrument can be picked; the sums, the chart and the table then show that instrument alone.
 *
 * The summary (sums + chart) and the table fold one by one, and what stays open takes the height
 * of what was folded: the table alone fills the view, the summary alone gives the height to the
 * chart. Next to each other the summary keeps to 45% of the view at most. Every part scrolls on its
 * own, so a view too small for it never cuts anything off. What is folded is remembered.
 *
 * A range of closing days (UTC, as the table's column) narrows the trades inside the period that
 * was loaded; the sums, the chart and the table are then of those days. The table comes in pages.
 */
export function HistoryView({ chart = true }: { chart?: boolean }) {
  const { active, digitsFor } = useInstruments();
  const q = useQuery(historyQuery());
  const [pick, setPick] = useState<string>(ALL);
  const [days, setDays] = useState<DayRange>(NO_RANGE);
  const paging = useTableRows();
  const { analyticsSummary: summaryOpen, analyticsTrades: tradesOpen } =
    useTerminalPrefs();
  const id = useId();
  const all = useMemo(
    () =>
      // a server from before the analytics covered every instrument sends one instrument and no name on a row
      (q.data?.trades ?? []).map((t) => ({
        ...t,
        instrument:
          t.instrument ??
          (q.data?.instrument && q.data.instrument !== ALL
            ? q.data.instrument
            : active),
      })),
    [q.data, active],
  );
  const instruments = useMemo(
    () => [...new Set(all.map((t) => t.instrument))].sort(),
    [all],
  );
  // an instrument picked earlier that has no trade any more falls back to all
  const shown = pick !== ALL && instruments.includes(pick) ? pick : ALL;
  const rows = useMemo(
    () =>
      all
        .filter((t) => shown === ALL || t.instrument === shown)
        .filter((t) => inDayRange(t.closed_utc, days))
        .sort((a, b) => a.closed_utc.localeCompare(b.closed_utc)),
    [all, shown, days],
  );
  const curve = useMemo(
    () =>
      rows.reduce<{ x: Date; y: number }[]>((acc, t) => {
        acc.push({
          x: new Date(t.closed_utc),
          y: (acc.at(-1)?.y ?? 0) + t.net_usd,
        });
        return acc;
      }, []),
    [rows],
  );
  const columns = useMemo<Column<TradeRow>[]>(
    () => [
      {
        id: 'closed',
        header: 'Closed (UTC)',
        cell: (t) => <span className="num">{closedShort(t.closed_utc)}</span>,
        sortValue: (t) => t.closed_utc,
      },
      {
        id: 'symbol',
        header: 'Symbol',
        cell: (t) => <b>{t.instrument}</b>,
        sortValue: (t) => t.instrument ?? '',
      },
      {
        id: 'side',
        header: 'Side',
        cell: (t) => (
          <Box
            component="span"
            sx={{
              color: t.side === 'BUY' ? 'terminal.up' : 'terminal.down',
              fontWeight: 700,
            }}
          >
            {t.side}
          </Box>
        ),
        sortValue: (t) => t.side,
      },
      {
        id: 'lots',
        header: 'Lots',
        align: 'right',
        cell: (t) => <span className="num">{t.lots.toFixed(2)}</span>,
        sortValue: (t) => t.lots,
      },
      {
        id: 'entry',
        header: 'Entry',
        align: 'right',
        cell: (t) => (
          <span className="num">
            {fmtP(t.entry, digitsFor(t.instrument ?? active))}
          </span>
        ),
      },
      {
        id: 'close',
        header: 'Close',
        align: 'right',
        cell: (t) => (
          <span className="num">
            {fmtP(t.close, digitsFor(t.instrument ?? active))}
          </span>
        ),
      },
      {
        id: 'net',
        header: 'Net',
        align: 'right',
        cell: (t) => (
          <Box
            component="span"
            className="num"
            sx={{
              color: t.net_usd >= 0 ? 'terminal.up' : 'terminal.down',
              fontWeight: 600,
            }}
          >
            {money(t.net_usd)}
          </Box>
        ),
        sortValue: (t) => t.net_usd,
      },
      {
        id: 'exit',
        header: 'Exit',
        cell: (t) => {
          // a kind this page does not know (a newer server) is shown as it came
          const exit = EXIT[t.exit_kind] as (typeof EXIT)['SL'] | undefined;
          return exit ? (
            <Tooltip title={exit.hint}>
              <Box component="span" sx={{ cursor: 'help' }}>
                {exit.label}
              </Box>
            </Tooltip>
          ) : (
            t.exit_kind
          );
        },
        sortValue: (t) => t.exit_kind,
      },
      {
        id: 'strategy',
        header: 'Strategy',
        muted: true,
        cell: (t) => t.playbook ?? t.strategy,
        sortValue: (t) => t.strategy,
      },
      {
        id: 'profile',
        header: 'Profile',
        muted: true,
        cell: (t) => t.risk_profile ?? '—',
        sortValue: (t) => t.risk_profile ?? '',
      },
      {
        id: 'config',
        header: 'Config',
        muted: true,
        cell: (t) =>
          t.archive_file ? (
            <RouterMuiLink
              to="/archive/$mode/$file"
              params={archiveParams(t.archive_file.replace(/^archive\//, ''))}
              className="num"
            >
              {t.config_hash ?? 'round'}
            </RouterMuiLink>
          ) : (
            <span className="num">{t.config_hash ?? '—'}</span>
          ),
        sortValue: (t) => t.config_hash ?? '',
      },
      {
        id: 'hold',
        header: 'Hold',
        align: 'right',
        muted: true,
        cell: (t) => holdText(t.hold_min),
        sortValue: (t) => t.hold_min ?? 0,
      },
    ],
    [active, digitsFor],
  );

  if (q.isPending) return <LoadingState />;
  if (q.isError)
    return <ErrorState error={q.error} onRetry={() => void q.refetch()} />;
  const d = q.data;
  const total = sumRows(rows);
  const showChart = chart && curve.length > 1;
  // the days that were loaded (counted from when they were read): nothing outside them can be picked
  const today = new Date(q.dataUpdatedAt).toISOString().slice(0, 10);
  const firstDay = new Date(q.dataUpdatedAt - d.days * 86_400_000)
    .toISOString()
    .slice(0, 10);
  return (
    <Box
      sx={{
        display: 'flex',
        flexDirection: 'column',
        gap: 0.75,
        height: '100%',
        minHeight: 0,
        overflow: 'auto',
      }}
    >
      <Fold
        id={`${id}-summary`}
        title="Summary"
        open={summaryOpen}
        onToggle={() => {
          terminalStore.set((p) => ({ analyticsSummary: !p.analyticsSummary }));
        }}
        detail={
          <>
            <Box
              component="span"
              sx={{ ...capsLabel, fontSize: 10, color: 'text.secondary' }}
            >
              {shown === ALL ? 'All instruments' : shown} ·{' '}
              {days.from || days.to
                ? `${days.from || 'start'} to ${days.to || 'today'}`
                : `last ${String(d.days)} days`}{' '}
              · {d.account_mode}
            </Box>
            {summaryOpen ? null : (
              // folded, the bar still says the total
              <Box
                component="span"
                className="num"
                sx={{
                  fontSize: 12,
                  fontWeight: 600,
                  color: total.net_usd >= 0 ? 'terminal.up' : 'terminal.down',
                }}
              >
                {aggText(total)}
              </Box>
            )}
          </>
        }
        actions={
          <>
            <DateRange
              label="Closed (UTC)"
              value={days}
              onChange={setDays}
              min={firstDay}
              max={today}
            />
            {instruments.length > 1 ? (
              <ToggleButtonGroup
                exclusive
                size="small"
                value={shown}
                onChange={(_, v: string | null) => {
                  if (v) setPick(v);
                }}
                aria-label="Instrument"
                sx={{ flexWrap: 'wrap', my: 0.25 }}
              >
                <ToggleButton value={ALL} sx={{ py: 0.25, fontSize: 11 }}>
                  All
                </ToggleButton>
                {instruments.map((k) => (
                  <ToggleButton
                    key={k}
                    value={k}
                    sx={{ py: 0.25, fontSize: 11 }}
                  >
                    {k}
                  </ToggleButton>
                ))}
              </ToggleButtonGroup>
            ) : null}
          </>
        }
        bodySx={{
          display: 'grid',
          gridTemplateColumns: showChart
            ? 'minmax(220px, 300px) minmax(0, 1fr)'
            : 'minmax(0, 1fr)',
          // one row as high as the body: the sums scroll inside it and the chart fills it
          gridTemplateRows: 'minmax(0, 1fr)',
          gap: 2,
          minHeight: 0,
          overflow: 'auto',
          ...(tradesOpen
            ? { flex: '0 1 auto', maxHeight: '45%' }
            : { flex: '1 1 0' }),
        }}
      >
        <Box sx={{ minWidth: 0, minHeight: 0, overflow: 'auto', pr: 0.5 }}>
          <AggRow label="All trades" a={total} />
          <AggRow
            label="With H4 trend"
            a={sumRows(rows.filter((t) => t.with_trend === true))}
          />
          <AggRow
            label="Against H4 trend"
            a={sumRows(rows.filter((t) => t.with_trend === false))}
          />
          <AggRow
            label="BUY"
            a={sumRows(rows.filter((t) => t.side === 'BUY'))}
          />
          <AggRow
            label="SELL"
            a={sumRows(rows.filter((t) => t.side === 'SELL'))}
          />
          {shown === ALL && instruments.length > 1 ? (
            <Box
              component="section"
              aria-label="By instrument"
              sx={{ mt: 1, pt: 1, borderTop: 1, borderColor: 'divider' }}
            >
              {instruments.map((k) => (
                <AggRow
                  key={k}
                  label={k}
                  a={sumRows(rows.filter((t) => t.instrument === k))}
                />
              ))}
            </Box>
          ) : null}
          {d.other_symbol_deals ? (
            <Box sx={{ mt: 1, fontSize: 11, color: 'text.secondary' }}>
              {d.other_symbol_deals} closing deal
              {d.other_symbol_deals === 1 ? '' : 's'} on symbols the bot does
              not trade are not counted here.
            </Box>
          ) : null}
        </Box>
        {showChart ? (
          // The chart takes the size of its cell (no height of its own): as high as the sums next
          // to the table, the whole height when the table is folded. Never under 240 x 180: a
          // smaller cell scrolls.
          <Box
            sx={{
              position: 'relative',
              minWidth: 0,
              minHeight: 180,
              overflow: 'auto',
            }}
          >
            <Box
              sx={{
                position: 'absolute',
                inset: 0,
                minWidth: 240,
                minHeight: 180,
              }}
            >
              <LineChart
                margin={{ left: 8, right: 16, top: 12, bottom: 8 }}
                xAxis={[
                  {
                    data: curve.map((c) => c.x),
                    scaleType: 'time',
                    valueFormatter: (v: Date) =>
                      v.toLocaleDateString('en-GB', {
                        day: '2-digit',
                        month: 'short',
                      }),
                  },
                ]}
                yAxis={[{ width: 56 }]}
                series={[
                  {
                    data: curve.map((c) => c.y),
                    label: 'Cumulative net USD',
                    showMark: false,
                    area: true,
                    color: (curve.at(-1)?.y ?? 0) >= 0 ? '#00c176' : '#ff4d4f',
                  },
                ]}
                grid={{ horizontal: true }}
                hideLegend
              />
            </Box>
          </Box>
        ) : null}
      </Fold>
      <Fold
        id={`${id}-trades`}
        title="Trades"
        open={tradesOpen}
        onToggle={() => {
          terminalStore.set((p) => ({ analyticsTrades: !p.analyticsTrades }));
        }}
        detail={
          <Box
            component="span"
            className="num"
            sx={{ fontSize: 11, color: 'text.secondary' }}
          >
            {rows.length}
          </Box>
        }
        // hidden, not unmounted: the table keeps the order it was sorted in
        keepMounted
        bodySx={{ flex: '1 1 0', minHeight: 180, overflow: 'auto' }}
      >
        <DataTable
          columns={columns}
          data={rows}
          getRowId={(t) => `${t.position_id}-${t.closed_utc}`}
          caption="Closed trades"
          empty="No closed trades in this period"
          initialSort={[{ id: 'closed', desc: true }]}
          pagination={paging}
        />
      </Fold>
    </Box>
  );
}
