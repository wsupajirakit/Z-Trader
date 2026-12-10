import Alert from '@mui/material/Alert';
import Box from '@mui/material/Box';
import Button from '@mui/material/Button';
import CircularProgress from '@mui/material/CircularProgress';
import Typography from '@mui/material/Typography';
import type { ReactNode } from 'react';
import { describeError } from '../api/client';

export function EmptyState({ children }: { children: ReactNode }) {
  return (
    <Box
      sx={{ p: 4, textAlign: 'center', color: 'text.secondary', fontSize: 12 }}
    >
      {children}
    </Box>
  );
}

export function LoadingState({ label = 'Loading…' }: { label?: string }) {
  return (
    <Box
      sx={{
        p: 4,
        display: 'flex',
        gap: 2,
        alignItems: 'center',
        justifyContent: 'center',
        color: 'text.secondary',
      }}
    >
      <CircularProgress size={14} />
      <Typography variant="caption">{label}</Typography>
    </Box>
  );
}

export function ErrorState({
  error,
  onRetry,
}: {
  error: unknown;
  onRetry?: () => void;
}) {
  return (
    <Box sx={{ p: 2 }}>
      <Alert
        severity="error"
        variant="outlined"
        action={
          onRetry ? (
            <Button color="inherit" onClick={onRetry}>
              Retry
            </Button>
          ) : undefined
        }
      >
        {describeError(error)}
      </Alert>
    </Box>
  );
}

/**
 * The last refresh failed while an earlier answer is still on screen: the answer stays, with a
 * line that says it is old and from when. For lists that refresh by themselves.
 */
export function RefreshFailed({
  error,
  loadedAt,
  onRetry,
}: {
  error: unknown;
  /** when the answer on screen was loaded (ms since epoch) */
  loadedAt: number;
  onRetry: () => void;
}) {
  return (
    <Alert
      severity="warning"
      variant="outlined"
      sx={{ mb: 1.5, py: 0, flexShrink: 0, alignItems: 'center', fontSize: 12 }}
      action={
        <Button color="inherit" size="small" onClick={onRetry}>
          Retry
        </Button>
      }
    >
      Could not refresh ({describeError(error)}). This is the answer of{' '}
      {new Date(loadedAt).toLocaleTimeString('en-GB', { hour12: false })}; it is
      tried again by itself.
    </Alert>
  );
}
