import ExpandMore from '@mui/icons-material/ExpandMore';
import Box from '@mui/material/Box';
import IconButton from '@mui/material/IconButton';
import Paper from '@mui/material/Paper';
import Tooltip from '@mui/material/Tooltip';
import type { SxProps, Theme } from '@mui/material/styles';
import type { ReactNode } from 'react';
import { toggleFold, useTerminalPrefs } from '../shell/terminalStore';
import { capsLabel } from '../theme/theme';

type SxItem = Exclude<SxProps<Theme>, readonly unknown[]>;
function asList(sx: SxProps<Theme> | undefined): SxItem[] {
  if (!sx) return [];
  return (Array.isArray(sx) ? sx : [sx]) as SxItem[];
}

/**
 * The terminal panel: a bordered box with a compact accent-coloured caps title bar (actions on the right)
 * and a body that scrolls on its own. `dragHandle` marks the title bar as the Launchpad drag handle.
 * The title bar carries a button that folds the panel down to that bar and back, in one of two
 * ways. With `foldId` the panel does it by itself: it remembers the fold under that id (unique in
 * the app) with the other preferences of the terminal and takes only the height of its bar while
 * folded; `useFold(foldId)` tells a page that has room to give away. With `onFold` the caller
 * keeps `folded` (the Launchpad, whose grid has to be told).
 */
export function Panel({
  title,
  actions,
  children,
  dense = false,
  scroll = true,
  dragHandle = false,
  folded = false,
  onFold,
  foldId,
  sx,
  bodySx,
  'aria-label': ariaLabel,
}: {
  title: ReactNode;
  actions?: ReactNode;
  children: ReactNode;
  dense?: boolean;
  scroll?: boolean;
  dragHandle?: boolean;
  /** only the title bar is shown */
  folded?: boolean;
  /** given: the panel can be folded from its title bar, and the caller keeps `folded` */
  onFold?: () => void;
  /** given: the panel folds by itself and remembers it under this id (unique in the app) */
  foldId?: string;
  sx?: SxProps<Theme>;
  bodySx?: SxProps<Theme>;
  'aria-label'?: string;
}) {
  const name = ariaLabel ?? (typeof title === 'string' ? title : undefined);
  const prefs = useTerminalPrefs();
  const own = foldId != null && !onFold;
  const isFolded = own ? prefs.folded.includes(foldId) : folded;
  const fold = own
    ? () => {
        toggleFold(foldId);
      }
    : onFold;
  return (
    <Paper
      component="section"
      aria-label={name}
      sx={[
        {
          display: 'flex',
          flexDirection: 'column',
          minHeight: 0,
          height: '100%',
          overflow: 'hidden',
        },
        ...asList(sx),
        // folded by itself: only as high as its bar, whatever height the page gave it (a grid
        // would stretch it to the height of its row)
        own && isFolded
          ? { height: 'auto', flex: '0 0 auto', alignSelf: 'start' }
          : {},
      ]}
    >
      <Box
        className={dragHandle ? 'zt-drag-handle' : undefined}
        sx={{
          display: 'flex',
          alignItems: 'center',
          gap: 1,
          minHeight: 30,
          px: 2,
          borderBottom: 1,
          borderColor: 'divider',
          bgcolor: 'terminal.panelAlt',
          cursor: dragHandle ? 'move' : undefined,
          flexShrink: 0,
        }}
      >
        {fold ? (
          <Tooltip title={isFolded ? 'Unfold this panel' : 'Fold this panel'}>
            <IconButton
              size="small"
              aria-label={`${isFolded ? 'Unfold' : 'Fold'} ${name ?? 'this panel'}`}
              aria-expanded={!isFolded}
              onClick={fold}
              onMouseDown={(e) => {
                // not the start of a drag
                e.stopPropagation();
              }}
              sx={{ p: 0.25, ml: -1 }}
            >
              <ExpandMore
                fontSize="small"
                sx={{
                  transform: isFolded ? 'rotate(-90deg)' : 'none',
                  transition: 'transform 150ms',
                }}
              />
            </IconButton>
          </Tooltip>
        ) : null}
        <Box
          component="h2"
          sx={{
            ...capsLabel,
            m: 0,
            fontSize: 10.5,
            color: 'primary.main',
            flex: 1,
            minWidth: 0,
            whiteSpace: 'nowrap',
            overflow: 'hidden',
            textOverflow: 'ellipsis',
          }}
        >
          {title}
        </Box>
        {actions ? (
          <Box
            sx={{ display: 'flex', alignItems: 'center', gap: 1 }}
            onMouseDown={(e) => {
              e.stopPropagation();
            }}
          >
            {actions}
          </Box>
        ) : null}
      </Box>
      {isFolded ? null : (
        <Box
          sx={[
            {
              flex: 1,
              minHeight: 0,
              overflow: scroll ? 'auto' : 'hidden',
              p: dense ? 0 : 2,
            },
            ...asList(bodySx),
          ]}
        >
          {children}
        </Box>
      )}
    </Paper>
  );
}

/** label/value row used in compact stat blocks */
export function Stat({
  label,
  value,
  tone,
}: {
  label: ReactNode;
  value: ReactNode;
  tone?: 'up' | 'down' | 'warn' | 'muted';
}) {
  const color =
    tone === 'up'
      ? 'terminal.up'
      : tone === 'down'
        ? 'terminal.down'
        : tone === 'warn'
          ? 'warning.main'
          : tone === 'muted'
            ? 'text.secondary'
            : 'text.primary';
  return (
    <Box
      sx={{
        display: 'flex',
        justifyContent: 'space-between',
        gap: 2,
        py: 0.5,
        fontSize: 12,
      }}
    >
      <Box component="span" sx={{ color: 'text.secondary' }}>
        {label}
      </Box>
      <Box
        component="span"
        className="num"
        sx={{ color, fontWeight: 600, textAlign: 'right' }}
      >
        {value}
      </Box>
    </Box>
  );
}
