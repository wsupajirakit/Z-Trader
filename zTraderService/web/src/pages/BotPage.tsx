import Box from '@mui/material/Box';
import Tab from '@mui/material/Tab';
import Tabs from '@mui/material/Tabs';
import { useQuery } from '@tanstack/react-query';
import { useState } from 'react';
import { PageHeader } from '../components/PageHeader';
import { PanelDeck, type DeckPanel } from '../components/PanelDeck';
import { statusQuery } from '../data/queries';
import { ActivityLogView } from '../features/activity/ActivityLogView';
import { AiSettings } from '../features/ai/AiSettings';
import { ExecutionPanel } from '../features/bot/ExecutionPanel';
import { ModeCards } from '../features/bot/ModeCards';
import { DailyStopCard } from '../features/risk/DailyStopCard';
import { RiskProfiles } from '../features/risk/RiskProfiles';
import { RiskSettingsForm } from '../features/risk/RiskSettingsForm';
import { toggleMinimized, useTerminalPrefs } from '../shell/terminalStore';
import { RecentArchive, SystemHealth } from '../workspace/statusPanels';

type BotTab = 'trader' | 'ai' | 'risk' | 'system';

/** the panels of each tab, row by row; `col` = a width of its own next to the others of its row */
const DECKS: Record<BotTab, DeckPanel[][]> = {
  trader: [
    [
      {
        id: 'bot.trader.execution',
        title: 'Execution control',
        col: '400px',
        render: () => <ExecutionPanel />,
      },
      {
        id: 'bot.trader.modes',
        title: 'Analysis rounds',
        render: () => <ModeCards />,
      },
    ],
    [
      {
        id: 'bot.trader.log',
        title: 'System log',
        height: 320,
        dense: true,
        scroll: false,
        render: () => <ActivityLogView />,
      },
    ],
  ],
  ai: [
    [
      {
        id: 'bot.ai.settings',
        title: 'AI decision settings',
        col: 'minmax(420px, 640px)',
        render: () => <AiSettings />,
      },
      {
        id: 'bot.ai.answers',
        title: 'Latest AI answers',
        render: () => <ModeCards />,
      },
    ],
  ],
  risk: [
    [
      {
        id: 'bot.risk.profiles',
        title: 'Risk profiles',
        render: () => <RiskProfiles />,
      },
      {
        id: 'bot.risk.today',
        title: 'Risk today',
        col: '320px',
        render: () => <DailyStopCard />,
      },
    ],
    [
      {
        id: 'bot.risk.limits',
        title: 'Risk limits',
        render: () => <RiskSettingsForm />,
      },
    ],
  ],
  system: [
    [
      {
        id: 'bot.system.health',
        title: 'Feed health',
        render: () => <SystemHealth />,
      },
      {
        id: 'bot.system.kill',
        title: 'Kill switch',
        render: () => <DailyStopCard />,
      },
    ],
    [
      {
        id: 'bot.system.rounds',
        title: 'Recent rounds',
        render: () => <RecentArchive />,
      },
      {
        id: 'bot.system.messages',
        title: 'System messages',
        height: 360,
        dense: true,
        scroll: false,
        render: () => <ActivityLogView />,
      },
    ],
  ],
};

/**
 * Bot operations, OpenTerminalUI Ops-dashboard style: one header, role tabs, panels in rows. Every
 * panel of every tab can be minimized into the bar above the rows and brought back from there; the
 * panels that stay open take its room. What is minimized is remembered.
 */
export function BotPage() {
  const [tab, setTab] = useState<BotTab>('trader');
  const { data: status } = useQuery(statusQuery);
  const { minimized } = useTerminalPrefs();
  return (
    <Box
      sx={{
        display: 'flex',
        flexDirection: 'column',
        height: '100%',
        minHeight: 0,
      }}
    >
      <PageHeader
        title="Bot operations"
        subtitle={
          status
            ? `${status.instrument.key} · ${status.enabled ? `loop on (${status.enabled_instruments.join(', ')} · ${status.modes.join('/')})` : 'loop off'} · ${status.accountMode}`
            : undefined
        }
      />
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
          onChange={(_e, v: BotTab) => {
            setTab(v);
          }}
          aria-label="Bot sections"
        >
          <Tab value="trader" label="Trader" />
          <Tab value="ai" label="AI" />
          <Tab value="risk" label="Risk" />
          <Tab value="system" label="System" />
        </Tabs>
      </Box>
      <Box
        sx={{
          flex: 1,
          minHeight: 0,
          overflow: 'auto',
          p: 2,
          display: 'flex',
          flexDirection: 'column',
        }}
      >
        <PanelDeck
          key={tab}
          rows={DECKS[tab]}
          minimized={minimized}
          onToggle={toggleMinimized}
        />
      </Box>
    </Box>
  );
}
