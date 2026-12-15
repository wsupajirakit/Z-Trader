import Box from '@mui/material/Box';
import ToggleButton from '@mui/material/ToggleButton';
import ToggleButtonGroup from '@mui/material/ToggleButtonGroup';
import { LineChart } from '@mui/x-charts/LineChart';
import { useQuery } from '@tanstack/react-query';
import { useMemo, useState } from 'react';
import type { TradeAgg, TradeRow } from '../../api/types';
import { DataTable, type Column } from '../../components/DataTable';
import { RouterMuiLink } from '../../components/RouterMuiLink';
import { archiveParams } from '../archive/archiveSearch';
import { Stat } from '../../components/Panel';
import { ErrorState, LoadingState } from '../../components/States';
import { historyQuery } from '../../data/queries';
import { useInstruments } from '../../data/useInstruments';
import { closedShort, fmtP, money } from '../../lib/format';
import { capsLabel } from '../../theme/theme';
import { holdText, sumRows } from './historyRows';

/** every instrument together */
const ALL = 'ALL';

function AggRow({ label, a }: { label: string; a: TradeAgg }) {
  return (
    <Stat
      label={label}
      value={`${String(a.trades)} · ${a.trades ? ((a.wins / a.trades) * 100).toFixed(0) : '0'}% · ${money(a.net_usd)}`}
      tone={a.net_usd >= 0 ? 'up' : 'down'}
    />
  );
}

/**
 * Closed trades of the last 30 days, every instrument: sums, cumulative P&L chart, table. One
 * instrument can be picked; the sums, the chart and the table then show that instrument alone.
 */
export function HistoryView({ chart = true }: { chart?: boolean }) {
  const { active, digitsFor } = useInstruments();
  const q = useQuery(historyQuery());
  const [pick, setPick] = useState<string>(ALL);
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
        .sort((a, b) => a.closed_utc.localeCompare(b.closed_utc)),
    [all, shown],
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
        cell: (t) => t.exit_kind,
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
  return (
    <Box
      sx={{
        display: 'flex',
        flexDirection: 'column',
        gap: 2,
        height: '100%',
        minHeight: 0,
      }}
    >
      <Box
        sx={{
          display: 'grid',
          gridTemplateColumns: chart ? 'minmax(220px, 300px) 1fr' : '1fr',
          gap: 2,
        }}
      >
        <Box>
          <Box
            sx={{ ...capsLabel, fontSize: 10, color: 'text.secondary', mb: 1 }}
          >
            {shown === ALL ? 'All instruments' : shown} · last {d.days} days ·{' '}
            {d.account_mode}
          </Box>
          {instruments.length > 1 ? (
            <ToggleButtonGroup
              exclusive
              size="small"
              value={shown}
              onChange={(_, v: string | null) => {
                if (v) setPick(v);
              }}
              aria-label="Instrument"
              sx={{ mb: 1, flexWrap: 'wrap' }}
            >
              <ToggleButton value={ALL} sx={{ py: 0.25, fontSize: 11 }}>
                All
              </ToggleButton>
              {instruments.map((k) => (
                <ToggleButton key={k} value={k} sx={{ py: 0.25, fontSize: 11 }}>
                  {k}
                </ToggleButton>
              ))}
            </ToggleButtonGroup>
          ) : null}
          <AggRow label="All trades" a={sumRows(rows)} />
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
        {chart && curve.length > 1 ? (
          <Box sx={{ height: 180 }}>
            <LineChart
              height={180}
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
        ) : null}
      </Box>
      <Box sx={{ flex: 1, minHeight: 160 }}>
        <DataTable
          columns={columns}
          data={rows}
          getRowId={(t) => `${t.position_id}-${t.closed_utc}`}
          caption="Closed trades"
          empty="No closed trades in this period"
          initialSort={[{ id: 'closed', desc: true }]}
        />
      </Box>
    </Box>
  );
}
