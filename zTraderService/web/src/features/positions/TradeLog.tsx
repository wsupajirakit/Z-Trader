import Box from '@mui/material/Box';
import Button from '@mui/material/Button';
import Chip from '@mui/material/Chip';
import Tooltip from '@mui/material/Tooltip';
import { useQuery } from '@tanstack/react-query';
import { useCallback, useId, useMemo, useRef, useState } from 'react';
import { describeError } from '../../api/client';
import { dashboardApi } from '../../api/dashboard';
import type { CancelledOrder, LedgerTrade } from '../../api/types';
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
import { TradeExport } from './TradeExport';
import { TradeStats } from './TradeStats';
import { UNNAMED_HINT, scopeText, symbolLabel } from './tradeStatsText';
import { OrderWhyDialog, TradeWhyDialog } from './TradeWhyDialog';
import { cancelBrief, reviewHint, whyLine } from './tradeWhyText';

/**
 * A row of the log: a trade of the ledger, or a waiting order the bot cancelled before it filled
 * (`cancelled`: it never became a position, so it has an order id and no position id).
 */
type LogRow = Omit<LedgerTrade, 'status'> & {
  status: LedgerTrade['status'] | 'CANCELLED';
  cancelled?: CancelledOrder;
};

const rowKey = (t: LogRow) =>
  t.cancelled ? `order:${t.cancelled.orderUuid}` : String(t.positionId);

const cancelledRow = (o: CancelledOrder): LogRow => ({
  positionId: 0,
  symbol: o.symbol,
  side: o.side,
  lots: o.lots,
  digits: o.digits,
  entry: o.entry ?? 0,
  ...(o.stopLoss == null ? {} : { stopLoss: o.stopLoss }),
  ...(o.takeProfit == null ? {} : { takeProfit: o.takeProfit }),
  openedAt: o.sentAt,
  ...(o.cancelledAt ? { closedAt: o.cancelledAt } : {}),
  status: 'CANCELLED',
  closedLots: 0,
  grossUsd: 0,
  commissionUsd: 0,
  swapUsd: 0,
  netUsd: 0,
  ...(o.mode ? { mode: o.mode } : {}),
  why: o.why,
  cancelled: o,
});

const at = (t: LogRow) => new Date(t.openedAt).getTime();

/**
 * The trades in the order the server sent them (newest first), with each cancelled order put in
 * at the time it was sent. No row is listed twice.
 */
function logRows(
  trades: readonly LedgerTrade[],
  cancelled: readonly CancelledOrder[],
): LogRow[] {
  const seen = new Set<string>();
  const once = (rows: LogRow[]) =>
    rows.filter((r) => {
      const k = rowKey(r);
      if (seen.has(k)) return false;
      seen.add(k);
      return true;
    });
  const gone = once(cancelled.map(cancelledRow)).sort((a, b) => at(b) - at(a));
  const out: LogRow[] = [];
  let i = 0;
  for (const t of once([...trades])) {
    for (let o = gone[i]; o && at(o) > at(t); o = gone[++i]) out.push(o);
    out.push(t);
  }
  return [...out, ...gone.slice(i)];
}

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

/** the totals above the table: folded away they are in the list of what is minimized */
const TOTALS = 'trades.log.totals';

/**
 * Every position of every instrument the account ever had since the ledger started (and the
 * history imported on its first run), newest first: running ones and closed ones with the broker's
 * own figures. The rows come a page at a time; the server sends 200 and the next 200 are asked for
 * when a page reaches past them. The first 200 refresh every 30 s.
 *
 * A range of opening days (the viewer's clock) and a pick of instruments narrow the list at the
 * server, so the totals, the figures and the number of pages are those of the range and the pick.
 * The totals (net result, wins and losses, profit factor, the dip, the runs, the splits) fold away
 * on their own.
 *
 * A waiting order the bot cancelled before it filled never became a position: it is listed all the
 * same, at the time it was sent, with why it was cancelled (a trade review, the rule dropping the
 * setup, the wait running out, the loop switched off).
 */
export function TradeLog() {
  const [days, setDays] = useState<DayRange>(NO_RANGE);
  /** the instruments picked; none = every one */
  const [picked, setPicked] = useState<string[]>([]);
  const range = useMemo(() => localDayRange(days), [days]);
  const symbol = picked.join(',');
  const rangeKey = `${String(range.from)}-${String(range.to)}-${symbol}`;
  const q = useQuery(tradesQuery('all', range, symbol || undefined));
  /** the pages after the first, of one range */
  const [older, setOlder] = useState<{
    key: string;
    trades: LedgerTrade[];
    cancelled: CancelledOrder[];
    cursor: number | null;
  } | null>(null);
  const [loading, setLoading] = useState(false);
  const busy = useRef(false);
  const [failed, setFailed] = useState<string | null>(null);
  /** the trade, or the cancelled order, whose reasons are shown */
  const [why, setWhy] = useState<LogRow | null>(null);
  const paging = useTableRows();
  const totalsOpen = !useTerminalPrefs().minimized.includes(TOTALS);
  const totalsId = useId();
  // while another range loads, the rows on screen are still those of the last one
  const settled = !q.isPlaceholderData;
  const mine = older?.key === rangeKey ? older : null;
  const next = mine ? mine.cursor : (q.data?.next_before ?? null);

  const rows = useMemo(
    () =>
      logRows(
        [...(q.data?.trades ?? []), ...(mine?.trades ?? [])],
        [...(q.data?.cancelled ?? []), ...(mine?.cancelled ?? [])],
      ),
    [q.data?.trades, q.data?.cancelled, mine],
  );

  const loadOlder = useCallback(() => {
    if (next == null || busy.current) return;
    busy.current = true;
    setLoading(true);
    setFailed(null);
    dashboardApi
      .trades({
        status: 'all',
        before: next,
        from: range.from,
        to: range.to,
        ...(symbol ? { symbol } : {}),
        cancelled: 1,
      })
      .then(
        (page) => {
          // under the key of the range it was asked for: a range picked since does not get its rows
          setOlder((o) => ({
            key: rangeKey,
            trades: [...(o?.key === rangeKey ? o.trades : []), ...page.trades],
            cancelled: [
              ...(o?.key === rangeKey ? o.cancelled : []),
              ...(page.cancelled ?? []),
            ],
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
  }, [next, range.from, range.to, symbol, rangeKey]);

  const columns = useMemo<Column<LogRow>[]>(
    () => [
      {
        id: 'status',
        header: 'Status',
        cell: (t) => {
          if (t.cancelled) {
            const c = cancelBrief(t.cancelled.reason);
            return (
              <Tooltip
                title={`This waiting order was cancelled before it filled, so no position was opened. ${c.review ? 'A trade review cancelled it: ' : ''}${c.text}`}
              >
                <Box
                  component="span"
                  sx={{ ...capsLabel, fontSize: 10, color: 'warning.main' }}
                >
                  Cancelled {c.review ? '· Review' : '· not filled'}
                </Box>
              </Tooltip>
            );
          }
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
        cell: (t) =>
          symbolLabel(t.symbol) === t.symbol ? (
            <b>{t.symbol}</b>
          ) : (
            <Tooltip title={UNNAMED_HINT}>
              <b>{symbolLabel(t.symbol)}</b>
            </Tooltip>
          ),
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
        // of a cancelled order: the price it waited at
        cell: (t) => (
          <span className="num">
            {fmtP(t.cancelled ? t.cancelled.entry : t.entry, t.digits)}
          </span>
        ),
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
          t.cancelled || (t.status === 'OPEN' && !t.closedLots) ? (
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
        // of a cancelled order: how long it waited
        cell: (t) =>
          t.cancelled && !t.closedAt
            ? '—'
            : fmtRunning(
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
          <Tooltip
            title={
              t.cancelled
                ? "Why this order was cancelled before it filled, and why it was sent: the trade reviews of it, the rule, its score, the AI's answer and the settings of that round"
                : "Why this trade was opened: the rule, its score, the AI's answer, the sizing and the settings of that round"
            }
          >
            <Button
              size="small"
              color="inherit"
              aria-label={
                t.cancelled
                  ? `Why the ${t.symbol} ${t.side} order was cancelled`
                  : `Why ${t.symbol} ${t.side} ${String(t.positionId)} was opened`
              }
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
                color: t.why || t.cancelled ? 'text.primary' : 'text.secondary',
              }}
            >
              {t.cancelled
                ? `Cancelled: ${cancelBrief(t.cancelled.reason).text}`
                : (whyLine(t.why) ?? 'No record of the order')}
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
  // what can be picked: every instrument of the ledger, and any picked one the server no longer lists.
  // An older server sends no list and ignores the pick: then there is nothing to pick from
  const symbols = q.data.symbols
    ? [...new Set([...q.data.symbols, ...picked])].sort()
    : [];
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
            px: 1.5,
            py: 1,
            borderBottom: 1,
            borderColor: 'divider',
            // a tall set of figures never pushes the table out of the panel: it scrolls on its own
            flexShrink: 1,
            minHeight: 0,
            maxHeight: '62%',
            overflowY: 'auto',
          }}
        >
          <TradeStats
            summary={s}
            stats={q.data.stats}
            scope={scopeText(days, picked)}
            refreshing={!settled}
          />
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
          getRowId={rowKey}
          caption="Trade log"
          empty={
            picked.length
              ? 'No trade matches these filters'
              : days.from || days.to
                ? 'No trade was opened in these days'
                : 'No trades yet'
          }
          pagination={{
            ...paging,
            // every trade and every cancelled order of the range, loaded or not
            total: s.open + s.closed + (s.cancelled ?? 0),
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
              {symbols.length ? (
                <Box
                  role="group"
                  aria-label="Symbol filter"
                  sx={{ display: 'flex', flexWrap: 'wrap', gap: 0.5 }}
                >
                  <Chip
                    size="small"
                    label="All symbols"
                    color={picked.length ? 'default' : 'primary'}
                    variant={picked.length ? 'outlined' : 'filled'}
                    aria-pressed={!picked.length}
                    onClick={() => {
                      setPicked([]);
                    }}
                  />
                  {symbols.map((k) => {
                    const on = picked.includes(k);
                    return (
                      <Chip
                        key={k}
                        size="small"
                        label={symbolLabel(k)}
                        title={symbolLabel(k) === k ? undefined : UNNAMED_HINT}
                        color={on ? 'primary' : 'default'}
                        variant={on ? 'filled' : 'outlined'}
                        aria-pressed={on}
                        onClick={() => {
                          setPicked((p) =>
                            p.includes(k)
                              ? p.filter((x) => x !== k)
                              : [...p, k].sort(),
                          );
                        }}
                      />
                    );
                  })}
                </Box>
              ) : null}
              <TradeExport range={range} days={days} symbol={symbol} />
            </Box>
          }
        />
      </Box>
      {why?.cancelled ? (
        <OrderWhyDialog
          order={why.cancelled}
          onClose={() => {
            setWhy(null);
          }}
        />
      ) : why && why.status !== 'CANCELLED' ? (
        <TradeWhyDialog
          trade={{ ...why, status: why.status }}
          onClose={() => {
            setWhy(null);
          }}
        />
      ) : null}
    </Box>
  );
}
