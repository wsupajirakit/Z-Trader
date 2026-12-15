import ExpandMore from '@mui/icons-material/ExpandMore';
import Box from '@mui/material/Box';
import ButtonBase from '@mui/material/ButtonBase';
import type { SxProps, Theme } from '@mui/material/styles';
import type { ReactNode } from 'react';
import { capsLabel } from '../theme/theme';

/**
 * A part of a panel that folds away under its own bar. The bar and the body are siblings, so the
 * body takes part in the parent's flex column directly (a table that fills what is left, a chart
 * that takes the height the folded part gave up). `actions` sit in the bar and stay when folded.
 * A folded body is unmounted; with `keepMounted` it is only hidden and keeps its state.
 */
export function Fold({
  id,
  title,
  detail,
  actions,
  open,
  onToggle,
  keepMounted = false,
  bodySx,
  children,
}: {
  id: string;
  title: string;
  /** shown in the bar after the title, folded or not */
  detail?: ReactNode;
  actions?: ReactNode;
  open: boolean;
  onToggle: () => void;
  keepMounted?: boolean;
  bodySx?: SxProps<Theme>;
  children: ReactNode;
}) {
  const mounted = open || keepMounted;
  return (
    <>
      <Box
        sx={{
          display: 'flex',
          flexWrap: 'wrap',
          alignItems: 'center',
          columnGap: 2,
          rowGap: 0.5,
          flexShrink: 0,
          borderBottom: 1,
          borderColor: 'divider',
        }}
      >
        <ButtonBase
          aria-expanded={open}
          aria-controls={mounted ? `${id}-body` : undefined}
          onClick={onToggle}
          sx={{
            flex: '1 1 auto',
            minWidth: 0,
            minHeight: 26,
            justifyContent: 'flex-start',
            flexWrap: 'wrap',
            columnGap: 1,
            pr: 1,
            fontFamily: 'inherit',
            textAlign: 'left',
            '&:hover, &.Mui-focusVisible': { bgcolor: 'action.hover' },
          }}
        >
          <ExpandMore
            fontSize="small"
            sx={{
              color: 'text.secondary',
              transform: open ? 'none' : 'rotate(-90deg)',
              transition: 'transform 150ms',
            }}
          />
          <Box component="span" sx={{ ...capsLabel, fontSize: 10.5 }}>
            {title}
          </Box>
          {detail}
        </ButtonBase>
        {actions}
      </Box>
      {mounted ? (
        <Box
          id={`${id}-body`}
          hidden={!open}
          sx={open ? bodySx : { display: 'none' }}
        >
          {children}
        </Box>
      ) : null}
    </>
  );
}

/**
 * The button alone, for a part that folds away somewhere else on the screen (a line of totals
 * above a table, switched from the table's toolbar). The caller renders or leaves out the part.
 */
export function FoldButton({
  label,
  open,
  onToggle,
  controls,
}: {
  label: string;
  open: boolean;
  onToggle: () => void;
  /** id of the part it folds, when that part is on screen */
  controls?: string;
}) {
  return (
    <ButtonBase
      aria-expanded={open}
      aria-controls={open ? controls : undefined}
      onClick={onToggle}
      sx={{
        minHeight: 26,
        columnGap: 0.5,
        pr: 1,
        fontFamily: 'inherit',
        '&:hover, &.Mui-focusVisible': { bgcolor: 'action.hover' },
      }}
    >
      <ExpandMore
        fontSize="small"
        sx={{
          color: 'text.secondary',
          transform: open ? 'none' : 'rotate(-90deg)',
          transition: 'transform 150ms',
        }}
      />
      <Box component="span" sx={{ ...capsLabel, fontSize: 10.5 }}>
        {label}
      </Box>
    </ButtonBase>
  );
}
