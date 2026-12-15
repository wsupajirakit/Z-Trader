import Box from '@mui/material/Box';
import Button from '@mui/material/Button';
import Chip from '@mui/material/Chip';
import MuiLink from '@mui/material/Link';
import Tooltip from '@mui/material/Tooltip';
import { useQuery } from '@tanstack/react-query';
import { Link, useRouterState } from '@tanstack/react-router';
import { RouterMuiLink } from '../components/RouterMuiLink';
import { StatusDot } from '../components/StatusDot';
import { settingsQuery, statusQuery } from '../data/queries';
import { ColorModeToggle } from '../theme/ColorModeToggle';
import { capsLabel } from '../theme/theme';
import { breadcrumb } from './breadcrumb';
import { BuildStatus } from './BuildStatus';
import { InstrumentSelect } from './InstrumentSelect';
import { NAV } from './navConfig';
import { UserMenu } from './UserMenu';
import { AI_MODE_LABEL } from '../features/ai/aiOptions';
import { RiskGuideButton } from '../features/help/RiskGuideButton';
import { TradeWindowChip } from '../features/schedule/TradeWindowChip';

const QUICK = ['terminal', 'chart', 'bot', 'strategy', 'trades'] as const;
const CRUMB_LINK = { '&:hover': { color: 'primary.main' } } as const;

/** brand row with quick links, bot instrument, account mode, feed, risk profile, AI mode, the risk guide, theme and user; the breadcrumb (every step before the last is a link back) and the running build below */
export function TopBar() {
  const { data: status } = useQuery(statusQuery);
  const { data: settings } = useQuery(settingsQuery);
  const pathname = useRouterState({ select: (s) => s.location.pathname });
  const search = useRouterState({ select: (s) => s.location.search });
  const live = status?.accountMode === 'LIVE';
  const crumbs = breadcrumb(pathname, search);
  const profile = settings?.risk_profile ?? null;
  const aiMode = settings?.ai_mode_selected ?? settings?.ai_mode;

  return (
    <Box
      component="header"
      sx={{
        borderBottom: 1,
        borderColor: 'divider',
        flexShrink: 0,
        bgcolor: 'background.paper',
      }}
    >
      <Box
        sx={{
          height: 40,
          display: 'flex',
          alignItems: 'center',
          gap: 2,
          px: 2,
        }}
      >
        <Box sx={{ display: 'flex', gap: 0.5 }}>
          {QUICK.map((id) => {
            const item = NAV.find((n) => n.id === id);
            if (!item) return null;
            const active =
              item.to === '/' ? pathname === '/' : pathname.startsWith(item.to);
            return (
              <Button
                key={id}
                component={Link}
                to={item.to}
                color={active ? 'primary' : 'inherit'}
                variant={active ? 'outlined' : 'text'}
                sx={{
                  fontSize: 10.5,
                  px: 1.5,
                  color: active ? undefined : 'text.secondary',
                }}
              >
                {item.label}
              </Button>
            );
          })}
        </Box>
        <Box sx={{ flex: 1 }} />
        <TradeWindowChip />
        <InstrumentSelect />
        <Tooltip
          title={
            live
              ? 'Real-money account — every order is live'
              : 'Practice account'
          }
        >
          <Chip
            label={status?.accountMode ?? '…'}
            color={live ? 'error' : 'default'}
            variant={live ? 'filled' : 'outlined'}
            sx={{
              ...capsLabel,
              fontWeight: 800,
              minWidth: 56,
              ...(live
                ? {
                    animation: 'ztLive 2s ease-in-out infinite',
                    '@keyframes ztLive': { '50%': { opacity: 0.7 } },
                  }
                : {}),
            }}
          />
        </Tooltip>
        <Tooltip
          title={
            status?.ctraderAuthorized
              ? 'cTrader connected and account authorized'
              : 'cTrader not connected'
          }
        >
          <Box
            sx={{
              display: 'flex',
              alignItems: 'center',
              gap: 1,
              fontSize: 10.5,
              ...capsLabel,
              color: 'text.secondary',
            }}
          >
            <StatusDot
              state={
                status ? (status.ctraderAuthorized ? 'ok' : 'error') : 'off'
              }
              pulse={!!status?.ctraderAuthorized}
            />
            {status?.ctraderAuthorized ? 'Live feed' : 'Offline'}
          </Box>
        </Tooltip>
        {profile ? (
          <Tooltip
            title={
              profile.modified
                ? `Changed since applied: ${profile.changed.join(', ')}`
                : 'Active risk profile'
            }
          >
            <Chip
              component={Link}
              to="/settings"
              clickable
              variant="outlined"
              label={`Risk: ${profile.name}${profile.modified ? ' *' : ''}`}
            />
          </Tooltip>
        ) : null}
        {aiMode ? (
          <Tooltip
            title={
              settings?.ai_mode !== aiMode
                ? `Selected ${AI_MODE_LABEL[aiMode] ?? aiMode}, running as TA only (API key missing)`
                : 'Decision mode'
            }
          >
            <Chip
              component={Link}
              to="/settings"
              clickable
              variant="outlined"
              color={aiMode === 'off' ? 'default' : 'info'}
              label={AI_MODE_LABEL[aiMode] ?? aiMode}
            />
          </Tooltip>
        ) : null}
        <RiskGuideButton />
        <ColorModeToggle />
        <UserMenu />
      </Box>
      <Box
        sx={{
          height: 20,
          display: 'flex',
          alignItems: 'center',
          px: 3,
          gap: 2,
          fontSize: 9.5,
          color: 'text.secondary',
          borderTop: 1,
          borderColor: 'divider',
        }}
      >
        <Box
          component="nav"
          sx={{
            display: 'flex',
            alignItems: 'center',
            gap: 1,
            minWidth: 0,
            overflow: 'hidden',
            whiteSpace: 'nowrap',
            ...capsLabel,
          }}
          aria-label="Breadcrumb"
        >
          {crumbs.map((c, i) => (
            <Box key={`${i}:${c.label}`} component="span">
              {i ? (
                <Box
                  component="span"
                  aria-hidden
                  sx={{ mx: 1, color: 'text.disabled' }}
                >
                  ›
                </Box>
              ) : null}
              {c.to && c.mode ? (
                <RouterMuiLink
                  to="/archive"
                  search={{ mode: c.mode }}
                  color="inherit"
                  sx={CRUMB_LINK}
                >
                  {c.label}
                </RouterMuiLink>
              ) : c.to ? (
                <MuiLink
                  component={Link}
                  to={c.to}
                  color="inherit"
                  underline="hover"
                  sx={CRUMB_LINK}
                >
                  {c.label}
                </MuiLink>
              ) : (
                <Box
                  component="span"
                  aria-current="page"
                  sx={{ color: 'text.primary' }}
                >
                  {c.label}
                </Box>
              )}
            </Box>
          ))}
        </Box>
        <Box sx={{ flex: 1 }} />
        {/* the running build: on this row it is never pushed out of view (the status bar clipped it) */}
        <Box sx={{ flexShrink: 0, fontSize: 10.5 }}>
          <BuildStatus server={status?.app} />
        </Box>
      </Box>
    </Box>
  );
}
