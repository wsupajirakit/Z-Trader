import Box from '@mui/material/Box';
import Tab from '@mui/material/Tab';
import Tabs from '@mui/material/Tabs';
import { useState } from 'react';
import { PageHeader } from '../components/PageHeader';
import { Panel } from '../components/Panel';
import { HistoryView } from '../features/history/HistoryView';
import { PositionsTable } from '../features/positions/PositionsTable';
import { TradeLog } from '../features/positions/TradeLog';
import { WhyNoTrade } from '../features/positions/WhyNoTrade';

export function TradesPage() {
  const [tab, setTab] = useState<'positions' | 'log' | 'history' | 'why'>(
    'positions',
  );
  return (
    <Box
      sx={{
        display: 'flex',
        flexDirection: 'column',
        height: '100%',
        minHeight: 0,
      }}
    >
      <PageHeader title="Trades" />
      <Box
        sx={{
          px: 2,
          borderBottom: 1,
          borderColor: 'divider',
          bgcolor: 'background.paper',
        }}
      >
        <Tabs
          value={tab}
          onChange={(_e, v: 'positions' | 'log' | 'history' | 'why') => {
            setTab(v);
          }}
          aria-label="Trades"
        >
          <Tab value="positions" label="Open positions" />
          <Tab value="log" label="Trade log (all)" />
          <Tab value="history" label="Analytics (30 days)" />
          <Tab value="why" label="Why no trade" />
        </Tabs>
      </Box>
      <Box sx={{ flex: 1, minHeight: 0, p: 2 }}>
        {tab === 'positions' ? (
          <Panel title="Open positions" dense foldId="trades:positions">
            <PositionsTable />
          </Panel>
        ) : tab === 'log' ? (
          <Panel title="Trade log · every instrument" dense foldId="trades:log">
            <TradeLog />
          </Panel>
        ) : tab === 'why' ? (
          <Panel title="Why the bot did or did not trade" foldId="trades:why">
            <WhyNoTrade />
          </Panel>
        ) : (
          <Panel title="Closed trades" foldId="trades:history">
            <HistoryView />
          </Panel>
        )}
      </Box>
    </Box>
  );
}
