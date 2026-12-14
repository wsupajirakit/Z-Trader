import Box from '@mui/material/Box';
import Checkbox from '@mui/material/Checkbox';
import FormControlLabel from '@mui/material/FormControlLabel';
import { useState } from 'react';
import type { IntradaySessionOption } from '../../api/types';
import { capsLabel } from '../../theme/theme';
import { bkkRange, etRange } from '../schedule/tradeWindows';
import { meanR } from './decision';

/**
 * The hours intraday trades in: any number of sessions, London open being the rule as it has
 * always traded. Each row carries what that session made alone in the nine-year replay, so the
 * price of longer hours is in view where they are switched on.
 */
export function IntradaySessions({
  options,
  selected,
  locked,
  onChange,
}: {
  options: readonly IntradaySessionOption[];
  selected: readonly string[];
  locked: boolean;
  onChange: (next: string[]) => void;
}) {
  // Bangkok times follow New York's summer time: read once, when the section opens
  const [now] = useState(() => new Date());
  const toggle = (key: string, on: boolean) => {
    const next = new Set(selected);
    if (on) next.add(key);
    else next.delete(key);
    // kept in the order of the trading day, as the server lists them
    onChange(options.filter((o) => next.has(o.key)).map((o) => o.key));
  };
  return (
    <Box>
      <Box
        sx={{ ...capsLabel, fontSize: 10, color: 'text.secondary', mb: 0.5 }}
      >
        Intraday sessions
      </Box>
      <Box
        role="group"
        aria-label="Intraday sessions"
        sx={{
          display: 'grid',
          gridTemplateColumns: 'minmax(170px, auto) auto auto 1fr',
          alignItems: 'center',
          columnGap: 2,
          fontSize: 12,
          overflowX: 'auto',
        }}
      >
        <Box sx={headSx}>Session</Box>
        <Box sx={headSx}>Entries, Bangkok</Box>
        <Box sx={headSx}>New York</Box>
        <Box sx={headSx}>Alone, replay 2018–2024</Box>
        {options.map((o) => (
          <Box key={o.key} sx={{ display: 'contents' }}>
            <FormControlLabel
              sx={{ m: 0 }}
              label={<span>{o.name}</span>}
              control={
                <Checkbox
                  size="small"
                  checked={selected.includes(o.key)}
                  disabled={locked}
                  onChange={(e) => {
                    toggle(o.key, e.target.checked);
                  }}
                />
              }
            />
            <Box className="num">{bkkRange([o.from, o.to], now)}</Box>
            <Box className="num" sx={{ color: 'text.secondary' }}>
              {etRange([o.from, o.to])}
            </Box>
            <Box className="num" sx={{ color: 'text.secondary' }}>
              {o.fills_per_week.toFixed(1)} fills/wk · {meanR(o.mean_r)} a trade
              · breaks the {o.range}
            </Box>
          </Box>
        ))}
      </Box>
      <Box sx={{ fontSize: 11, color: 'text.secondary', mt: 0.5 }}>
        Each session enters the first 15-minute close outside its range, once
        per side. The figures are that session alone on the four instruments,
        after costs: none of them is an edge, so more sessions mean more trades
        at about that result each. Where two sessions cover the same minute,
        London open keeps its hours. All sessions share the position, cooldown
        and waiting-order limits.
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
