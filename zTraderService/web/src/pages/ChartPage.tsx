import Box from '@mui/material/Box';
import { Panel } from '../components/Panel';
import { ChartView } from '../features/chart/ChartView';
import { ModeCards } from '../features/bot/ModeCards';
import { useFold } from '../shell/terminalStore';

export function ChartPage() {
  const [chartOpen] = useFold('chart:chart');
  return (
    <Box
      sx={{
        display: 'grid',
        // a folded chart leaves its room to the rounds below
        gridTemplateRows: chartOpen
          ? 'minmax(360px, 1fr) auto'
          : 'auto minmax(0, 1fr)',
        gap: 2,
        p: 2,
        height: '100%',
        minHeight: 0,
      }}
    >
      <Panel title="Chart" dense scroll={false} foldId="chart:chart">
        <ChartView />
      </Panel>
      <Box sx={{ maxHeight: chartOpen ? 280 : 'none', minHeight: 0 }}>
        <Panel title="Analysis rounds" foldId="chart:rounds">
          <ModeCards />
        </Panel>
      </Box>
    </Box>
  );
}
