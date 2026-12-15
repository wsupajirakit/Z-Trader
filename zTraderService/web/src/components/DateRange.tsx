import Close from '@mui/icons-material/Close';
import Box from '@mui/material/Box';
import IconButton from '@mui/material/IconButton';
import InputBase from '@mui/material/InputBase';
import Tooltip from '@mui/material/Tooltip';
import { NO_RANGE, type DayRange } from '../lib/dayRange';
import { capsLabel } from '../theme/theme';

const inputSx = {
  fontSize: 11,
  '& input': { py: 0.25, px: 0.5, width: 104 },
  border: 1,
  borderColor: 'divider',
  borderRadius: 0.5,
} as const;

/**
 * A range of days, both ends optional: two date inputs and a button that clears them. `label` says
 * which date of a row the range is about ("Opened", "Closed (UTC)").
 */
export function DateRange({
  label,
  value,
  onChange,
  min,
  max,
}: {
  label: string;
  value: DayRange;
  onChange: (next: DayRange) => void;
  /** the earliest and the latest day that can be picked */
  min?: string;
  max?: string;
}) {
  return (
    <Box
      role="group"
      aria-label={`${label}: range of days`}
      sx={{
        display: 'flex',
        alignItems: 'center',
        gap: 0.75,
        flexWrap: 'wrap',
      }}
    >
      <Box
        component="span"
        sx={{ ...capsLabel, fontSize: 10, color: 'text.secondary' }}
      >
        {label}
      </Box>
      <InputBase
        type="date"
        value={value.from}
        onChange={(e) => {
          onChange({ ...value, from: e.target.value });
        }}
        inputProps={{
          'aria-label': `${label} from`,
          min,
          max: value.to || max,
        }}
        sx={inputSx}
      />
      <Box component="span" sx={{ fontSize: 11, color: 'text.secondary' }}>
        to
      </Box>
      <InputBase
        type="date"
        value={value.to}
        onChange={(e) => {
          onChange({ ...value, to: e.target.value });
        }}
        inputProps={{
          'aria-label': `${label} to`,
          min: value.from || min,
          max,
        }}
        sx={inputSx}
      />
      {value.from || value.to ? (
        <Tooltip title="Every day">
          <IconButton
            size="small"
            aria-label={`Clear the ${label} days`}
            onClick={() => {
              onChange(NO_RANGE);
            }}
            sx={{ p: 0.25 }}
          >
            <Close sx={{ fontSize: 14 }} />
          </IconButton>
        </Tooltip>
      ) : null}
    </Box>
  );
}
