import Box from '@mui/material/Box';
import Chip from '@mui/material/Chip';
import Tooltip from '@mui/material/Tooltip';
import { noop, useQuery, useQueryClient } from '@tanstack/react-query';
import { useEffect, useState } from 'react';
import type { WhyMode, WhySummary } from '../../api/types';
import {
  EmptyState,
  ErrorState,
  LoadingState,
  RefreshFailed,
} from '../../components/States';
import { whyQuery } from '../../data/queries';
import { capsLabel } from '../../theme/theme';

/** kinds that mean "the mode was not allowed to trade at that moment" */
const IDLE = new Set(['outside_window', 'news', 'market_closed', 'mode_off']);

function ModeBlock({ m }: { m: WhyMode }) {
  return (
    <Box sx={{ mb: 3 }}>
      <Box sx={{ display: 'flex', alignItems: 'baseline', gap: 2, mb: 1 }}>
        <Box sx={{ ...capsLabel, fontSize: 11.5, color: 'primary.main' }}>
          {m.mode}
        </Box>
        <Box sx={{ fontSize: 11.5, color: 'text.secondary' }}>
          <b className="num">{m.orders}</b> order{m.orders === 1 ? '' : 's'} ·{' '}
          <b className="num">{m.eligible}</b> round
          {m.eligible === 1 ? '' : 's'} it could trade in ·{' '}
          <span className="num">{m.rounds}</span> rounds in all
        </Box>
      </Box>
      <Box
        component="table"
        sx={{
          width: '100%',
          fontSize: 12,
          borderCollapse: 'collapse',
          '& td': {
            py: 0.5,
            pr: 2,
            borderBottom: 1,
            borderColor: 'divider',
            verticalAlign: 'top',
          },
        }}
      >
        <tbody>
          {m.reasons.map((r) => (
            <Box
              component="tr"
              key={`${r.kind}|${r.label}`}
              sx={{ color: IDLE.has(r.kind) ? 'text.disabled' : undefined }}
            >
              <Box
                component="td"
                className="num"
                sx={{ width: 56, textAlign: 'right', fontWeight: 700 }}
              >
                {r.count}×
              </Box>
              <td>
                <Tooltip title={r.example} placement="top-start">
                  <Box
                    component="span"
                    sx={{
                      color:
                        r.kind === 'order'
                          ? 'success.main'
                          : r.kind === 'error'
                            ? 'error.main'
                            : undefined,
                    }}
                  >
                    {r.label}
                  </Box>
                </Tooltip>
              </td>
              <Box
                component="td"
                className="num"
                sx={{ color: 'text.secondary', whiteSpace: 'nowrap' }}
              >
                {Object.entries(r.instruments)
                  .sort((a, b) => b[1] - a[1])
                  .map(([k, n]) => `${k} ${String(n)}`)
                  .join(' · ')}
              </Box>
            </Box>
          ))}
        </tbody>
      </Box>
    </Box>
  );
}

/** the answer for one day: the sentence, then what stopped the rounds of each mode */
function DayAnswer({ s }: { s: WhySummary }) {
  return (
    <>
      <Box
        sx={{
          fontSize: 12.5,
          mb: 3,
          color: s.orders ? 'text.primary' : 'warning.main',
        }}
      >
        {s.headline}
      </Box>
      {s.modes.length ? (
        s.modes.map((m) => <ModeBlock key={m.mode} m={m} />)
      ) : (
        <EmptyState>
          No round was recorded for this day.{' '}
          {s.loop_enabled
            ? 'The loop is running: the first rounds will show here.'
            : 'The loop is off.'}
        </EmptyState>
      )}
    </>
  );
}

/**
 * Why the bot did or did not trade on a day: per mode, the rounds it ran, the rounds in which it
 * was allowed to trade, and what stopped the rest, most frequent first. Days are UTC days (07:00
 * to 07:00 in Bangkok), the day the daily stop and the once-a-day break rule count by.
 *
 * The row of days never leaves the screen: it comes from today's answer, which stays loaded
 * whichever day is shown. The days that are over are read once in the background, so a click on
 * one shows it without a request. A refresh that fails leaves the last answer in place.
 */
export function WhyNoTrade() {
  const [day, setDay] = useState<string | undefined>(undefined);
  const qc = useQueryClient();
  const live = useQuery(whyQuery(undefined));
  const q = useQuery(whyQuery(day));

  const today = live.data?.today;
  const days = live.data
    ? [...new Set([...live.data.days, live.data.today])]
        .sort()
        .reverse()
        .slice(0, 14)
    : [];
  const past = days.filter((d) => d !== today).join(',');
  useEffect(() => {
    for (const d of past ? past.split(',') : [])
      void qc.query(whyQuery(d)).catch(noop);
  }, [past, qc]);

  if (!live.data)
    return live.isError ? (
      <ErrorState error={live.error} onRetry={() => void live.refetch()} />
    ) : (
      <LoadingState />
    );
  const shown = day ?? live.data.today;
  const s = q.data;
  return (
    <Box>
      <Box sx={{ display: 'flex', gap: 1, flexWrap: 'wrap', mb: 2 }}>
        {days.map((d) => (
          <Chip
            key={d}
            label={d === today ? `${d} · today` : d}
            color={d === shown ? 'primary' : 'default'}
            variant={d === shown ? 'filled' : 'outlined'}
            aria-pressed={d === shown}
            onClick={() => {
              setDay(d === today ? undefined : d);
            }}
          />
        ))}
      </Box>
      {s ? (
        <>
          {q.isError ? (
            <RefreshFailed
              error={q.error}
              loadedAt={q.dataUpdatedAt}
              onRetry={() => void q.refetch()}
            />
          ) : null}
          <DayAnswer s={s} />
        </>
      ) : q.isError ? (
        <ErrorState error={q.error} onRetry={() => void q.refetch()} />
      ) : (
        <LoadingState label={`Loading ${shown}…`} />
      )}
      <Box sx={{ fontSize: 11, color: 'text.secondary' }}>
        Days are UTC days (07:00 to 07:00 in Bangkok). Greyed rows are rounds in
        which the mode may not trade (outside its window, market closed). Hover
        a reason for the full text of the latest round.
      </Box>
    </Box>
  );
}
