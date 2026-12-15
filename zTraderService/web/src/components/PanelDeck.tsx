import ExpandMore from '@mui/icons-material/ExpandMore';
import Remove from '@mui/icons-material/Remove';
import Box from '@mui/material/Box';
import Button from '@mui/material/Button';
import IconButton from '@mui/material/IconButton';
import Tooltip from '@mui/material/Tooltip';
import type { ReactNode } from 'react';
import { SHARE, rowColumns } from './deckLayout';
import { Panel } from './Panel';
import { EmptyState } from './States';

export interface DeckPanel {
  /** unique in the app: what is minimized is remembered under it */
  id: string;
  title: string;
  /** its width on a wide screen next to the other panels of its row, as a grid track; default: a share of what is left */
  col?: string;
  /** a height of its own, for a panel that scrolls inside (a log); without it the panel is as high as its row */
  height?: number;
  dense?: boolean;
  scroll?: boolean;
  render: () => ReactNode;
}

/**
 * Panels in rows, each of which can be minimized from its title bar. A minimized panel is never
 * closed: it sits as a button in the dock above the rows, and a click there brings it back.
 * What stays open takes the room: the open panels of a row share its width (one alone has all of
 * it), a row with none takes no height, and a panel with a height of its own grows into the height
 * the view has left. Put it in a flex column that scrolls.
 */
export function PanelDeck({
  rows,
  minimized,
  onToggle,
}: {
  rows: readonly (readonly DeckPanel[])[];
  /** ids of the minimized panels */
  minimized: readonly string[];
  onToggle: (id: string) => void;
}) {
  const all = rows.flat();
  const docked = all.filter((p) => minimized.includes(p.id));
  return (
    <Box
      sx={{
        display: 'flex',
        flexDirection: 'column',
        gap: 2,
        flex: '1 0 auto',
        minWidth: 0,
      }}
    >
      {docked.length ? (
        <Box
          component="nav"
          aria-label="Minimized panels"
          sx={{ display: 'flex', flexWrap: 'wrap', gap: 1, flexShrink: 0 }}
        >
          {docked.map((p) => (
            <Tooltip key={p.id} title="Bring this panel back">
              <Button
                size="small"
                variant="outlined"
                color="inherit"
                aria-label={`Expand ${p.title}`}
                startIcon={
                  <ExpandMore
                    fontSize="small"
                    sx={{ transform: 'rotate(-90deg)' }}
                  />
                }
                onClick={() => {
                  onToggle(p.id);
                }}
              >
                {p.title}
              </Button>
            </Tooltip>
          ))}
        </Box>
      ) : null}
      {docked.length === all.length ? (
        <EmptyState>
          Every panel here is minimized. Pick one above to bring it back.
        </EmptyState>
      ) : null}
      {rows.map((row) => {
        const open = row.filter((p) => !minimized.includes(p.id));
        if (!open.length) return null;
        return (
          <Box
            key={row.map((p) => p.id).join('+')}
            sx={{
              display: 'grid',
              gridTemplateColumns: { xs: SHARE, lg: rowColumns(open) },
              gap: 2,
              alignItems: 'start',
              // a row with a panel that has its own height takes the height that is left
              flex: open.some((p) => p.height) ? '1 0 auto' : '0 0 auto',
            }}
          >
            {open.map((p) => {
              const panel = (
                <Panel
                  key={p.id}
                  title={p.title}
                  dense={p.dense}
                  scroll={p.scroll ?? true}
                  sx={{ minWidth: 0 }}
                  actions={
                    <Tooltip title="Minimize: it stays in the bar above">
                      <IconButton
                        size="small"
                        aria-label={`Minimize ${p.title}`}
                        onClick={() => {
                          onToggle(p.id);
                        }}
                        sx={{ p: 0.25 }}
                      >
                        <Remove sx={{ fontSize: 16 }} />
                      </IconButton>
                    </Tooltip>
                  }
                >
                  {p.render()}
                </Panel>
              );
              // A height of its own: at least that, and all of a row that grew. The panel is laid
              // over its cell, so what it holds (a long log) never makes the row higher.
              return p.height ? (
                <Box
                  key={p.id}
                  sx={{
                    position: 'relative',
                    alignSelf: 'stretch',
                    minWidth: 0,
                    minHeight: p.height,
                  }}
                >
                  <Box sx={{ position: 'absolute', inset: 0 }}>{panel}</Box>
                </Box>
              ) : (
                panel
              );
            })}
          </Box>
        );
      })}
    </Box>
  );
}
