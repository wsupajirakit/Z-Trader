import ChevronLeft from '@mui/icons-material/ChevronLeft';
import ChevronRight from '@mui/icons-material/ChevronRight';
import Box from '@mui/material/Box';
import Button from '@mui/material/Button';
import IconButton from '@mui/material/IconButton';
import Tooltip from '@mui/material/Tooltip';
import { AdapterDayjs } from '@mui/x-date-pickers/AdapterDayjs';
import { DatePicker } from '@mui/x-date-pickers/DatePicker';
import { LocalizationProvider } from '@mui/x-date-pickers/LocalizationProvider';
import dayjs from 'dayjs';
import { useMemo } from 'react';

/** a day as the server names it */
const KEY = 'YYYY-MM-DD';

/**
 * One day out of the days that have a record: a date field with a calendar, an arrow to the day
 * before and to the day after, and a jump back to today. A day without a record cannot be picked:
 * it is greyed in the calendar and the arrows step over it.
 *
 * Days are calendar days by name ("2026-12-15"), as the server counts them; nothing here converts
 * a clock or a time zone, so the server's "today" is passed in and the calendar does not mark the
 * browser's own.
 */
export function DayPicker({
  label,
  value,
  days,
  today,
  onChange,
}: {
  /** what the day is, for the field's label and the names of the buttons */
  label: string;
  value: string;
  /** every day that can be shown */
  days: readonly string[];
  today: string;
  onChange: (day: string) => void;
}) {
  const known = useMemo(() => [...new Set(days)].sort(), [days]);
  const at = known.indexOf(value);
  const before = at > 0 ? known[at - 1] : undefined;
  const after = at >= 0 && at < known.length - 1 ? known[at + 1] : undefined;
  const first = known[0];
  const last = known[known.length - 1];

  return (
    <LocalizationProvider dateAdapter={AdapterDayjs}>
      <Box
        role="group"
        aria-label={`${label}: choose a day`}
        sx={{
          display: 'flex',
          alignItems: 'center',
          gap: 0.5,
          flexWrap: 'wrap',
        }}
      >
        <Tooltip title={before ? `The day before: ${before}` : ''}>
          <span>
            <IconButton
              size="small"
              aria-label="The day before"
              disabled={!before}
              onClick={() => {
                if (before) onChange(before);
              }}
            >
              <ChevronLeft fontSize="small" />
            </IconButton>
          </span>
        </Tooltip>
        <DatePicker
          label={label}
          value={dayjs(value)}
          format="DD MMM YYYY"
          views={['day']}
          minDate={first ? dayjs(first) : undefined}
          maxDate={last ? dayjs(last) : undefined}
          shouldDisableDate={(d) => !known.includes(d.format(KEY))}
          disableHighlightToday
          onChange={(d) => {
            if (!d?.isValid()) return;
            const next = d.format(KEY);
            if (next !== value && known.includes(next)) onChange(next);
          }}
          slotProps={{
            textField: { size: 'small', sx: { width: 178 } },
          }}
        />
        <Tooltip title={after ? `The day after: ${after}` : ''}>
          <span>
            <IconButton
              size="small"
              aria-label="The day after"
              disabled={!after}
              onClick={() => {
                if (after) onChange(after);
              }}
            >
              <ChevronRight fontSize="small" />
            </IconButton>
          </span>
        </Tooltip>
        <Button
          size="small"
          variant={value === today ? 'contained' : 'outlined'}
          aria-pressed={value === today}
          onClick={() => {
            if (value !== today) onChange(today);
          }}
          sx={{ ml: 0.5 }}
        >
          Today
        </Button>
      </Box>
    </LocalizationProvider>
  );
}
