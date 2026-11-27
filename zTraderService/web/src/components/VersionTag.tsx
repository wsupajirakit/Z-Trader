import Box from '@mui/material/Box';
import Tooltip from '@mui/material/Tooltip';
import {
  type AppBuild,
  buildDetails,
  pageBuild,
  versionLabel,
} from '../lib/appVersion';

/**
 * The version of the running build, one line. Used on every screen: the sign-in and password pages,
 * the error pages, the status bar, the user menu and the account page.
 */
export function VersionTag({
  brand = false,
  build,
  inherit = false,
}: {
  /** prefix the product name ("Z Trader v1.1.0 · 81ca2c9") */
  brand?: boolean;
  /** defaults to the build this page was loaded from */
  build?: AppBuild | null;
  /** take the font size of the surrounding text (status bar) */
  inherit?: boolean;
}) {
  const b = build === undefined ? pageBuild() : build;
  return (
    <Tooltip title={buildDetails(b)}>
      <Box
        component="span"
        className="num"
        data-testid="app-version"
        aria-label={`Version ${versionLabel(b)}`}
        sx={{
          fontSize: inherit ? 'inherit' : 11,
          color: 'text.secondary',
          whiteSpace: 'nowrap',
        }}
      >
        {brand ? 'Z Trader ' : ''}
        {versionLabel(b)}
      </Box>
    </Tooltip>
  );
}
