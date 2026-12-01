import Box from '@mui/material/Box';
import Chip from '@mui/material/Chip';
import Tooltip from '@mui/material/Tooltip';
import { useQuery } from '@tanstack/react-query';
import { useState } from 'react';
import { StatusDot } from '../../components/StatusDot';
import { tradeWindowsQuery } from '../../data/queries';
import { summarize } from './tradeWindows';
import { TradeWindowsDialog } from './TradeWindowsDialog';

/**
 * header badge: is it trade-window time (scalp/intraday windows), until / from when, one dot per
 * symbol — green inside its window, amber market open but outside, grey market closed. Same
 * summarize() as the dialog banner, so the two always agree. Click for the full schedule.
 */
export function TradeWindowChip() {
  const { data } = useQuery(tradeWindowsQuery);
  const [open, setOpen] = useState(false);
  if (!data) return null;
  const s = summarize(data, new Date());

  const tip = (
    <Box sx={{ fontSize: 11.5, display: 'grid', gap: 0.5 }}>
      {s.symbols.map((x) => (
        <div key={x.key}>
          {x.emoji} <b>{x.key}</b>: {x.text}
        </div>
      ))}
      <Box sx={{ mt: 0.5, color: 'grey.400' }}>
        {s.loop} Times in Bangkok. Click for the full schedule.
      </Box>
    </Box>
  );

  return (
    <>
      <Tooltip title={tip}>
        <Chip
          clickable
          data-testid="trade-window-chip"
          aria-haspopup="dialog"
          onClick={() => {
            setOpen(true);
          }}
          variant="outlined"
          color={
            s.state === 'ok'
              ? 'success'
              : s.state === 'warn'
                ? 'warning'
                : 'default'
          }
          label={
            <Box sx={{ display: 'flex', alignItems: 'center', gap: 1.25 }}>
              <span>{s.headline}</span>
              {s.symbols.map((x) => (
                <Box
                  key={x.key}
                  component="span"
                  data-testid={`trade-window-dot-${x.key}`}
                  data-state={x.state}
                  aria-label={`${x.key} ${x.state === 'ok' ? 'in window' : x.state === 'warn' ? 'out of window' : 'market closed'}`}
                  sx={{
                    display: 'inline-flex',
                    alignItems: 'center',
                    gap: 0.5,
                  }}
                >
                  {x.emoji}
                  <StatusDot
                    state={x.state}
                    pulse={x.state === 'ok' && data.loop_enabled}
                  />
                </Box>
              ))}
              {data.loop_enabled ? null : (
                <Box component="span" sx={{ color: 'text.secondary' }}>
                  · loop off
                </Box>
              )}
            </Box>
          }
          sx={{ fontWeight: 600 }}
        />
      </Tooltip>
      {open ? (
        <TradeWindowsDialog
          data={data}
          onClose={() => {
            setOpen(false);
          }}
        />
      ) : null}
    </>
  );
}
