import Box from '@mui/material/Box';
import { Panel } from '../components/Panel';
import { NewsList } from '../features/news/NewsList';
import { PositionsTable } from '../features/positions/PositionsTable';
import { DailyStopCard } from '../features/risk/DailyStopCard';
import { useFold, useTerminalPrefs } from './terminalStore';

export const CONTEXT_RAIL_WIDTH = 288;

/** right-hand stack of small panels (OpenTerminalUI's Context Rail): risk, positions, news */
export function ContextRail() {
  const { contextRail } = useTerminalPrefs();
  const [positionsOpen] = useFold('rail:positions');
  const [newsOpen] = useFold('rail:news');
  if (!contextRail) return null;
  // a folded panel is as high as its bar: the room goes to the panels left open
  const room = (open: boolean, share: string) =>
    open ? { flex: `1 1 ${share}`, minHeight: 0 } : { flexShrink: 0 };
  return (
    <Box
      component="aside"
      aria-label="Context"
      sx={{
        width: CONTEXT_RAIL_WIDTH,
        flexShrink: 0,
        borderLeft: 1,
        borderColor: 'divider',
        display: { xs: 'none', lg: 'flex' },
        flexDirection: 'column',
        gap: 1,
        p: 1,
        bgcolor: 'background.default',
        minHeight: 0,
      }}
    >
      <Box sx={{ flexShrink: 0 }}>
        <Panel title="Risk today" scroll={false} foldId="rail:risk">
          <DailyStopCard />
        </Panel>
      </Box>
      <Box sx={room(positionsOpen, '40%')}>
        <Panel title="Open positions" dense foldId="rail:positions">
          <PositionsTable compact />
        </Panel>
      </Box>
      <Box sx={room(newsOpen, '60%')}>
        <Panel title="News" foldId="rail:news">
          <NewsList limit={12} compact />
        </Panel>
      </Box>
    </Box>
  );
}
