import Box from '@mui/material/Box';
import Button from '@mui/material/Button';
import Paper from '@mui/material/Paper';
import { Link, type ErrorComponentProps } from '@tanstack/react-router';
import { describeError } from '../api/client';
import { VersionTag } from '../components/VersionTag';

function Card({
  title,
  children,
}: {
  title: string;
  children: React.ReactNode;
}) {
  return (
    <Box
      sx={{ p: 6, display: 'grid', placeItems: 'center', minHeight: '60vh' }}
    >
      <Box sx={{ maxWidth: 480, width: '100%' }}>
        <Paper sx={{ p: 5 }}>
          <Box component="h2" sx={{ m: 0, mb: 2, fontSize: 15 }}>
            {title}
          </Box>
          {children}
        </Paper>
        <Box sx={{ mt: 2, textAlign: 'center' }}>
          <VersionTag brand />
        </Box>
      </Box>
    </Box>
  );
}

export function NotFound() {
  return (
    <Card title="Page not found">
      <Button component={Link} to="/" variant="outlined">
        Back to the terminal
      </Button>
    </Card>
  );
}

export function RouteError({ error, reset }: ErrorComponentProps) {
  return (
    <Card title="Something went wrong">
      <Box sx={{ color: 'text.secondary', mb: 3, fontSize: 12 }}>
        {describeError(error)}
      </Box>
      <Button variant="contained" onClick={reset}>
        Try again
      </Button>
    </Card>
  );
}
