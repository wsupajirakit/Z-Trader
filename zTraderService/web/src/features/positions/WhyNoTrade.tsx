import Box from '@mui/material/Box';
import Chip from '@mui/material/Chip';
import Tooltip from '@mui/material/Tooltip';
import { useQuery } from '@tanstack/react-query';
import { useState } from 'react';
import type { WhyMode } from '../../api/types';
import { EmptyState, ErrorState, LoadingState } from '../../components/States';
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

/**
 * Why the bot did or did not trade on a day: per mode, the rounds it ran, the rounds in which it
 * was allowed to trade, and what stopped the rest, most frequent first. Days are UTC days (07:00
 * to 07:00 in Bangkok), the day the daily stop and the once-a-day break rule count by.
 */
export function WhyNoTrade() {
  const [day, setDay] = useState<string | undefined>(undefined);
  const q = useQuery(whyQuery(day));
  if (q.isPending) return <LoadingState />;
  if (q.isError)
    return <ErrorState error={q.error} onRetry={() => void q.refetch()} />;
  const s = q.data;
  const days = [...new Set([...s.days, s.today])].sort().reverse().slice(0, 14);
  return (
    <Box>
      <Box sx={{ display: 'flex', gap: 1, flexWrap: 'wrap', mb: 2 }}>
        {days.map((d) => (
          <Chip
            key={d}
            label={d === s.today ? `${d} · today` : d}
            color={d === s.day ? 'primary' : 'default'}
            variant={d === s.day ? 'filled' : 'outlined'}
            onClick={() => {
              setDay(d === s.today ? undefined : d);
            }}
          />
        ))}
      </Box>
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
      <Box sx={{ fontSize: 11, color: 'text.secondary' }}>
        Days are UTC days (07:00 to 07:00 in Bangkok). Greyed rows are rounds in
        which the mode may not trade (outside its window, market closed). Hover
        a reason for the full text of the latest round.
      </Box>
    </Box>
  );
}
