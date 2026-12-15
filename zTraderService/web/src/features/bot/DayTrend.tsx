import Box from '@mui/material/Box';
import ToggleButton from '@mui/material/ToggleButton';
import ToggleButtonGroup from '@mui/material/ToggleButtonGroup';
import { useQuery } from '@tanstack/react-query';
import { dashboardApi } from '../../api/dashboard';
import { qk } from '../../api/queryKeys';
import type { SettingsUpdate } from '../../api/types';
import { settingsQuery } from '../../data/queries';
import { useAction } from '../../data/useAction';
import { capsLabel } from '../../theme/theme';
import { useCan } from '../auth/session';
import {
  DAY_TREND_CHOICES,
  DAY_TREND_MEASURED,
  dayTrendText,
  formatDayTrend,
  parseDayTrend,
} from './dayTrendRule';

/**
 * The day-trend rule, per instrument: off (the rule as it traded before) or a lookback in days.
 * With it on, an intraday break is traded only on the side the daily close has moved over that
 * many days. The bot ships with it on for gold at 60 days (the server says what its default is);
 * what is saved here replaces that, Off included. Each row carries what 60 days did in the
 * replay, so what it costs and what it saved is in view where it is chosen. Saved at once; not
 * part of a risk profile.
 */
export function DayTrend({ instruments }: { instruments: readonly string[] }) {
  const { data: s } = useQuery(settingsQuery);
  const canOperate = useCan('operator');
  const save = useAction({
    fn: (body: SettingsUpdate) => dashboardApi.saveSettings(body),
    invalidate: [qk.dashboard.settings],
    success: (_r, body) => `Day trend saved: ${body.day_trend ?? ''}`,
    failure: (m) => `Could not save the day trend: ${m}`,
    tag: 'loop',
  });
  // a service older than this setting does not send it: nothing to show
  if (s?.day_trend === undefined) return null;
  const rule = parseDayTrend(s.day_trend);
  const byDefault = dayTrendText(s.day_trend_default);
  // the selected instruments, and any other that has the rule on
  const rows = [
    ...instruments,
    ...Object.keys(rule).filter((k) => !instruments.includes(k)),
  ];
  const ro = !canOperate || save.isPending;
  return (
    <Box>
      <Box
        sx={{ ...capsLabel, fontSize: 10, color: 'text.secondary', mb: 0.5 }}
      >
        Day trend (intraday)
      </Box>
      <Box
        sx={{
          display: 'grid',
          gridTemplateColumns: 'minmax(80px, auto) auto 1fr',
          alignItems: 'center',
          columnGap: 2,
          rowGap: 0.5,
          fontSize: 12,
          overflowX: 'auto',
        }}
      >
        <Box sx={headSx}>Instrument</Box>
        <Box sx={headSx}>Trade only with the daily trend of</Box>
        <Box sx={headSx}>60 days against the rule without it, replay</Box>
        {rows.map((key) => {
          const days = rule[key] ?? 0;
          const choices = [
            ...DAY_TREND_CHOICES,
            ...(days && !DAY_TREND_CHOICES.some((c) => c === days)
              ? [days]
              : []),
          ];
          return (
            <Box key={key} sx={{ display: 'contents' }}>
              <Box className="num">{key}</Box>
              <ToggleButtonGroup
                exclusive
                size="small"
                value={days}
                disabled={ro}
                aria-label={`Day trend ${key}`}
                onChange={(_e, v: number | null) => {
                  if (v === null || v === days) return;
                  // 0 = off: an instrument without days is left out of the text
                  save.mutate({
                    day_trend: formatDayTrend({ ...rule, [key]: v }),
                  });
                }}
              >
                <ToggleButton value={0} sx={{ py: 0.25 }}>
                  Off
                </ToggleButton>
                {choices.map((c) => (
                  <ToggleButton key={c} value={c} sx={{ py: 0.25 }}>
                    {c} days
                  </ToggleButton>
                ))}
              </ToggleButtonGroup>
              <Box className="num" sx={{ color: 'text.secondary' }}>
                {DAY_TREND_MEASURED[key] ?? 'not replayed'}
              </Box>
            </Box>
          );
        })}
      </Box>
      <Box sx={{ fontSize: 11, color: 'text.secondary', mt: 0.5 }}>
        {byDefault
          ? `With nothing saved the bot uses ${byDefault}, the owner's choice. `
          : ''}
        Off is the rule as it traded before. With a lookback, an intraday break
        is traded only on the side the daily close has moved over that many
        days: about four trades in ten are left out. On gold it beat the rule in
        2018–2022 and 2023–2024 and made 3.3R less in 2025–2026, the last check
        registered for it. 60 days was the highest of the lookbacks in
        2018–2022; 90 and 120 days come to the same within a few R. What is left
        makes about zero: it removes losing trades, it is not an edge. Saved at
        once, for the running loop as well; not part of a risk profile.
      </Box>
    </Box>
  );
}

const headSx = {
  ...capsLabel,
  fontSize: 9.5,
  color: 'text.disabled',
  pb: 0.25,
} as const;
