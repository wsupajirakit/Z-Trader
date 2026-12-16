import Box from '@mui/material/Box';
import ToggleButton from '@mui/material/ToggleButton';
import ToggleButtonGroup from '@mui/material/ToggleButtonGroup';
import { useQuery } from '@tanstack/react-query';
import { dashboardApi } from '../../api/dashboard';
import { qk } from '../../api/queryKeys';
import type { SettingsUpdate, WindowMode } from '../../api/types';
import { settingsQuery } from '../../data/queries';
import { useAction } from '../../data/useAction';
import { capsLabel } from '../../theme/theme';
import { useCan } from '../auth/session';

/** the modes that trade in windows of the day, in the order the server stores them */
const WINDOW_MODES: readonly { id: WindowMode; label: string; life: string }[] =
  [
    {
      id: 'scalp',
      label: 'Scalp',
      life: 'a scalp order waits up to 45 minutes (limit) or two hours (stop)',
    },
    {
      id: 'intraday',
      label: 'Intraday',
      life: 'an intraday stop order waits up to two hours',
    },
  ];

/**
 * What happens to the waiting orders of a mode when its window closes. A window (the intraday
 * sessions, the scalp hours) stops new orders only: an order already waiting lives on at the
 * broker until its own expiry and can fill after the close. Per mode: keep it (as the bot has
 * always traded) or cancel it at the close. Shown for the modes that have windows and are
 * selected. Saved at once, here only: it is not read from the server's environment and is not
 * part of a risk profile.
 */
export function WindowClose({ modes }: { modes: readonly string[] }) {
  const { data: s } = useQuery(settingsQuery);
  const canOperate = useCan('operator');
  const save = useAction({
    fn: (body: SettingsUpdate) => dashboardApi.saveSettings(body),
    invalidate: [qk.dashboard.settings],
    success: (_r, body) =>
      `Window close saved: cancel waiting orders of ${body.cancel_at_window_close?.join(', ') || 'no mode'}`,
    failure: (m) => `Could not save the window close: ${m}`,
    tag: 'loop',
  });
  // a service older than this setting does not send it: nothing to show
  const on = s?.cancel_at_window_close;
  const rows = WINDOW_MODES.filter((m) => modes.includes(m.id));
  if (on === undefined || !rows.length) return null;
  const ro = !canOperate || save.isPending;
  return (
    <Box>
      <Box
        sx={{ ...capsLabel, fontSize: 10, color: 'text.secondary', mb: 0.5 }}
      >
        When a window closes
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
        <Box sx={headSx}>Mode</Box>
        <Box sx={headSx}>Orders still waiting to fill</Box>
        <Box sx={headSx}>Left alone</Box>
        {rows.map((m) => {
          const cancel = on.includes(m.id);
          return (
            <Box key={m.id} sx={{ display: 'contents' }}>
              <Box>{m.label}</Box>
              <ToggleButtonGroup
                exclusive
                size="small"
                value={cancel ? 'cancel' : 'keep'}
                disabled={ro}
                aria-label={`Waiting ${m.id} orders when the window closes`}
                onChange={(_e, v: 'keep' | 'cancel' | null) => {
                  if (v === null || (v === 'cancel') === cancel) return;
                  const next = new Set(on);
                  if (v === 'cancel') next.add(m.id);
                  else next.delete(m.id);
                  save.mutate({
                    cancel_at_window_close: WINDOW_MODES.map(
                      (x) => x.id,
                    ).filter((id) => next.has(id)),
                  });
                }}
              >
                <ToggleButton value="keep" sx={{ py: 0.25 }}>
                  Keep
                </ToggleButton>
                <ToggleButton value="cancel" sx={{ py: 0.25 }}>
                  Cancel
                </ToggleButton>
              </ToggleButtonGroup>
              <Box sx={{ color: 'text.secondary' }}>{m.life}</Box>
            </Box>
          );
        })}
      </Box>
      <Box sx={{ fontSize: 11, color: 'text.secondary', mt: 0.5 }}>
        A window stops new orders only. Keep is the bot as it has always traded:
        an order placed inside the window waits on at the broker until its own
        expiry, and can fill after the window has closed. Cancel takes the
        waiting orders of that mode away within a minute of the close; they are
        listed in the trade log with that reason. Open positions are never
        touched by this: they keep their stop, target and management. A news
        blackout is not the end of a window. Not measured: the replay keeps
        waiting orders, so what Cancel does to the result is not known. Saved at
        once, for the running loop as well; set here only, not part of a risk
        profile.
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
