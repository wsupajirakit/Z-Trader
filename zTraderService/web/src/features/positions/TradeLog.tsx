import Box from '@mui/material/Box';
import Button from '@mui/material/Button';
import Tooltip from '@mui/material/Tooltip';
import { useQuery } from '@tanstack/react-query';
import { useCallback, useId, useMemo, useRef, useState } from 'react';
import { describeError } from '../../api/client';
import { dashboardApi } from '../../api/dashboard';
import type { LedgerTrade } from '../../api/types';
import { DataTable, type Column } from '../../components/DataTable';
import { DateRange } from '../../components/DateRange';
import { FoldButton } from '../../components/Fold';
import {
  ErrorState,
  LoadingState,
  RefreshFailed,
} from '../../components/States';
import { tradesQuery } from '../../data/queries';
import { NO_RANGE, localDayRange, type DayRange } from '../../lib/dayRange';
import { fmtP } from '../../lib/format';
import { fmtRunning, fmtUsd } from '../../lib/pnl';
import {
  toggleMinimized,
  useTableRows,
  useTerminalPrefs,
} from '../../shell/terminalStore';
import { capsLabel } from '../../theme/theme';
import { TradeWhyDialog } from './TradeWhyDialog';
import { reviewHint, whyLine } from './tradeWhyText';

const REASON: Record<string, { label: string; color: string; hint: string }> = {
  TP: { label: 'TP', color: 'terminal.up', hint: 'Closed at its take-profit' },
  SL: { label: 'SL', color: 'terminal.down', hint: 'Closed at its stop-loss' },
  MANUAL: {
    label: 'Manual',
    color: 'text.secondary',
    hint: 'Closed at market (dashboard, bot or broker app)',
  },
  TIME: {
    label: 'Time',
    color: 'text.secondary',
    hint: 'Closed by the bot at its time exit (scalp: end of the New York day)',
  },
  REVIEW: {
    label: 'Review',
    color: 'text.secondary',
    hint: 'Closed by a trade review: a trigger fired and the AI chose to close',
  },
};

const when = (iso?: string) =>
  iso ? new Date(iso).toLocaleString('en-GB', { hour12: false }) : '—';

/** the line of totals above the table: folded away it is in the list of what is minimized */
const TOTALS = 'trades.log.totals';

/**
 * Every position of every instrument the account ever had since the ledger started (and the
 * history imported on its first run), newest first: running ones and closed ones with the broker's
 * own figures. The rows come a page at a time; the server sends 200 and the next 200 are asked for
 * when a page reaches past them. The first 200 refresh every 30 s.
 *
 * A range of opening days (the viewer's clock) narrows the list at the server, so the totals and
 * the number of pages are those of the range. The line of totals folds away on its own.
 */
export function TradeLog() {
  const [days, setDays] = useState<DayRange>(NO_RANGE);
  const range = useMemo(() => localDayRange(days), [days]);
  const rangeKey = `${String(range.from)}-${String(range.to)}`;
  const q = useQuery(tradesQuery('all', range));
  /** the pages after the first, of one range */
  const [older, setOlder] = useState<{
    key: string;
    trades: LedgerTrade[];
    cursor: number | null;
  } | null>(null);
  const [loading, setLoading] = useState(false);
  const busy = useRef(false);
  const [failed, setFailed] = useState<string | null>(null);
  /** the trade whose reasons are shown */
  const [why, setWhy] = useState<LedgerTrade | null>(null);
  const paging = useTableRows();
  const totalsOpen = !useTerminalPrefs().minimized.includes(TOTALS);
  const totalsId = useId();
  // while another range loads, the rows on screen are still those of the last one
  const settled = !q.isPlaceholderData;
  const mine = older?.key === rangeKey ? older : null;
  const next = mine ? mine.cursor : (q.data?.next_before ?? null);

  const rows = useMemo(() => {
    const first = q.data?.trades ?? [];
    const seen = new Set(first.map((t) => t.positionId));
    return [
      ...first,
      ...(mine?.trades ?? []).filter((t) => !seen.has(t.positionId)),
    ];
  }, [q.data?.trades, mine]);

  const loadOlder = useCallback(() => {
    if (next == null || busy.current) return;
    busy.current = true;
    setLoading(true);
    setFailed(null);
    dashboardApi
      .trades({ status: 'all', before: next, from: range.from, to: range.to })
      .then(
        (page) => {
          // under the key of the range it was asked for: a range picked since does not get its rows
          setOlder((o) => ({
            key: rangeKey,
            trades: [...(o?.key === rangeKey ? o.trades : []), ...page.trades],
            cursor: page.next_before,
          }));
        },
        (e: unknown) => {
          setFailed(describeError(e));
        },
      )
      .finally(() => {
        busy.current = false;
        setLoading(false);
      });
  }, [next, range.from, range.to, rangeKey]);

  const columns = useMemo<Column<LedgerTrade>[]>(
    () => [
      {
        id: 'status',
        header: 'Status',
        cell: (t) => {
          if (t.status === 'OPEN')
            return (
              <Box
                component="span"
                sx={{ ...capsLabel, fontSize: 10, color: 'terminal.up' }}
              >
                ● Running
              </Box>
            );
          const r = t.closeReason ? REASON[t.closeReason] : null;
          // a close by a trade review says which trigger fired and what the AI answered
          const review = t.closeReason === 'REVIEW' ? reviewHint(t.why) : null;
          return (
            <Tooltip
              title={
                review
                  ? `Closed by a trade review: ${review}`
                  : (r?.hint ?? 'Closed (read back from history)')
              }
            >
              <Box
                component="span"
                sx={{
                  ...capsLabel,
                  fontSize: 10,
                  color: r?.color ?? 'text.secondary',
                }}
              >
                Closed {r ? `· ${r.label}` : ''}
              </Box>
            </Tooltip>
          );
        },
        sortValue: (t) => t.status,
      },
      {
        id: 'symbol',
        header: 'Symbol',
        cell: (t) => <b>{t.symbol}</b>,
        sortValue: (t) => t.symbol,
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
      },
      {
        id: 'lots',
        header: 'Lots',
        align: 'right',
        cell: (t) => <span className="num">{t.lots.toFixed(2)}</span>,
      },
      {
        id: 'entry',
        header: 'Entry',
        align: 'right',
        cell: (t) => <span className="num">{fmtP(t.entry, t.digits)}</span>,
      },
      {
        id: 'sl',
        header: 'SL',
        align: 'right',
        muted: true,
        cell: (t) => (
          <Tooltip title="Stop-loss: where it stood at the last look, or at the close. The level the order was sent with is under Why.">
            <span className="num">{fmtP(t.stopLoss ?? null, t.digits)}</span>
          </Tooltip>
        ),
      },
      {
        id: 'tp',
        header: 'TP',
        align: 'right',
        muted: true,
        cell: (t) => (
          <span className="num">{fmtP(t.takeProfit ?? null, t.digits)}</span>
        ),
      },
      {
        id: 'close',
        header: 'Close',
        align: 'right',
        cell: (t) => (
          <span className="num">{fmtP(t.closePrice ?? null, t.digits)}</span>
        ),
      },
      {
        id: 'net',
        header: 'Net P&L',
        align: 'right',
        cell: (t) =>
          t.status === 'OPEN' && !t.closedLots ? (
            '—'
          ) : (
            <Tooltip
              title={`Gross ${fmtUsd(t.grossUsd)} · commission ${fmtUsd(t.commissionUsd)} · swap ${fmtUsd(t.swapUsd)}`}
            >
              <Box
                component="span"
                className="num"
                sx={{
                  color: t.netUsd >= 0 ? 'terminal.up' : 'terminal.down',
                  fontWeight: 700,
                }}
              >
                {fmtUsd(t.netUsd)}
              </Box>
            </Tooltip>
          ),
        sortValue: (t) => t.netUsd,
      },
      {
        id: 'held',
        header: 'Held',
        align: 'right',
        muted: true,
        cell: (t) =>
          fmtRunning(
            new Date(t.openedAt).getTime(),
            t.closedAt ? new Date(t.closedAt).getTime() : Date.now(),
          ),
      },
      {
        id: 'opened',
        header: 'Opened',
        muted: true,
        cell: (t) => when(t.openedAt),
        sortValue: (t) => t.openedAt,
      },
      {
        id: 'closed',
        header: 'Closed',
        muted: true,
        cell: (t) => when(t.closedAt),
      },
      {
        id: 'mode',
        header: 'Mode',
        muted: true,
        // with the intraday session it was opened in: "INTRADAY · New York open"
        cell: (t) =>
          [t.mode ?? t.strategy, t.why?.session]
            .filter((x): x is string => !!x)
            .join(' · ') || '—',
      },
      {
        id: 'why',
        header: 'Why',
        cell: (t) => (
          <Tooltip title="Why this trade was opened: the rule, its score, the AI's answer, the sizing and the settings of that round">
            <Button
              size="small"
              color="inherit"
              aria-label={`Why ${t.symbol} ${t.side} ${String(t.positionId)} was opened`}
              onClick={() => {
                setWhy(t);
              }}
              sx={{
                display: 'block',
                maxWidth: 340,
                px: 0.75,
                textAlign: 'left',
                textTransform: 'none',
                letterSpacing: 0,
                fontWeight: 400,
                fontSize: 12,
                overflow: 'hidden',
                textOverflow: 'ellipsis',
                whiteSpace: 'nowrap',
                color: t.why ? 'text.primary' : 'text.secondary',
              }}
            >
              {whyLine(t.why) ?? 'No record of the order'}
            </Button>
          </Tooltip>
        ),
      },
    ],
    [],
  );

  // a refresh that failed leaves the last list on screen, marked as old
  if (q.data === undefined)
    return q.isError ? (
      <ErrorState error={q.error} onRetry={() => void q.refetch()} />
    ) : (
      <LoadingState />
    );
  const s = q.data.summary;
  return (
    <Box
      sx={{
        display: 'flex',
        flexDirection: 'column',
        height: '100%',
        minHeight: 0,
      }}
    >
      {q.isError ? (
        <RefreshFailed
          error={q.error}
          loadedAt={q.dataUpdatedAt}
          onRetry={() => void q.refetch()}
        />
      ) : null}
      {totalsOpen ? (
        <Box
          id={totalsId}
          aria-label="Trade log summary"
          sx={{
            ...capsLabel,
            fontSize: 10,
            display: 'flex',
            flexWrap: 'wrap',
            columnGap: 2,
            px: 1.5,
            py: 0.75,
            borderBottom: 1,
            borderColor: 'divider',
            flexShrink: 0,
          }}
        >
          <span>{s.open} running</span>
          <span>
            {s.closed} closed · {s.wins} won
            {s.closed ? ` (${Math.round((s.wins / s.closed) * 100)}%)` : ''}
          </span>
          <Box sx={{ flex: 1 }} />
          <span>
            Net{' '}
            <Box
              component="span"
              className="num"
              sx={{
                color: s.net_usd >= 0 ? 'terminal.up' : 'terminal.down',
                fontSize: 13,
                fontWeight: 700,
              }}
            >
              {fmtUsd(s.net_usd)}
            </Box>
          </span>
        </Box>
      ) : null}
      {failed ? (
        <Box
          role="alert"
          sx={{
            display: 'flex',
            alignItems: 'center',
            gap: 1,
            px: 1.5,
            py: 0.5,
            fontSize: 12,
            color: 'warning.main',
            borderBottom: 1,
            borderColor: 'divider',
            flexShrink: 0,
          }}
        >
          Older trades could not be loaded: {failed}
          <Button
            size="small"
            onClick={() => {
              setFailed(null);
            }}
          >
            Try again
          </Button>
        </Box>
      ) : null}
      <Box sx={{ flex: 1, minHeight: 0, overflow: 'auto' }}>
        <DataTable
          columns={columns}
          data={rows}
          getRowId={(t) => String(t.positionId)}
          caption="Trade log"
          empty={
            days.from || days.to
              ? 'No trade was opened in these days'
              : 'No trades yet'
          }
          pagination={{
            ...paging,
            // every trade of the range, loaded or not
            total: s.open + s.closed,
            // not after a failure (the line above asks again), not for a range still on its way
            onNeedMore: failed || !settled ? undefined : loadOlder,
            loading: loading || !settled,
          }}
          toolbar={
            <Box
              sx={{
                display: 'flex',
                flexWrap: 'wrap',
                alignItems: 'center',
                columnGap: 1.5,
              }}
            >
              <FoldButton
                label="Totals"
                open={totalsOpen}
                onToggle={() => {
                  toggleMinimized(TOTALS);
                }}
                controls={totalsId}
              />
              <DateRange label="Opened" value={days} onChange={setDays} />
            </Box>
          }
        />
      </Box>
      {why ? (
        <TradeWhyDialog
          trade={why}
          onClose={() => {
            setWhy(null);
          }}
        />
      ) : null}
    </Box>
  );
}
