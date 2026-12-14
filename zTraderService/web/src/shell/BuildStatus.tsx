import Box from '@mui/material/Box';
import Tooltip from '@mui/material/Tooltip';
import { VersionTag } from '../components/VersionTag';
import {
  type AppBuild,
  isStale,
  pageBuild,
  versionLabel,
} from '../lib/appVersion';

/**
 * The build the server is running now. A tab left open across a deploy still runs the old page:
 * that is flagged here, with a click to reload.
 */
export function BuildStatus({ server }: { server: AppBuild | undefined }) {
  const page = pageBuild();
  if (!isStale(page, server))
    return <VersionTag build={server ?? page} inherit />;
  return (
    <Tooltip
      title={`The server now runs ${versionLabel(server)}; this page is still ${versionLabel(page)}. Click to reload.`}
    >
      <Box
        component="button"
        type="button"
        data-testid="app-version"
        onClick={() => {
          window.location.reload();
        }}
        sx={{
          all: 'unset',
          cursor: 'pointer',
          color: 'warning.main',
          whiteSpace: 'nowrap',
        }}
      >
        {versionLabel(server)} · reload
      </Box>
    </Tooltip>
  );
}
