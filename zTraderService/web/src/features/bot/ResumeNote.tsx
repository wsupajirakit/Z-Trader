import Box from '@mui/material/Box';
import type { BotStatus } from '../../api/types';

/**
 * What happens to the loop after a deploy or a restart, said where the loop is started: whether
 * GOLD_RESUME_LOOP is on in the server's environment (the only place it can be set) and what the
 * last Start or Stop saved. Lets the owner check the setting reached the server without its log.
 */
export function ResumeNote({
  resume,
}: {
  resume: BotStatus['resume_after_restart'];
}) {
  if (!resume) return null;
  const back = resume.on && resume.saved === 'running';
  const text = !resume.on
    ? 'Off: GOLD_RESUME_LOOP is not "true" in this server\'s environment. To keep a running loop running across a deploy, set it there and redeploy; the loop that runs now is remembered.'
    : resume.saved === 'running'
      ? 'Runs again: GOLD_RESUME_LOOP is on, and the loop was last started.'
      : resume.saved === 'stopped'
        ? 'Stays off: GOLD_RESUME_LOOP is on, and the loop was last stopped.'
        : 'Stays off until Start is pressed once: GOLD_RESUME_LOOP is on, and nothing has been saved yet.';
  return (
    <Box
      role="note"
      aria-label="After a deploy or restart"
      sx={{
        display: 'flex',
        gap: 1,
        alignItems: 'baseline',
        fontSize: 12,
        px: 1.25,
        py: 0.75,
        border: 1,
        borderRadius: 1,
        borderColor: back ? 'terminal.up' : 'divider',
        color: 'text.secondary',
      }}
    >
      <Box
        component="span"
        aria-hidden
        sx={{ color: back ? 'terminal.up' : 'warning.main', fontSize: 10 }}
      >
        ●
      </Box>
      <span>
        <Box component="b" sx={{ color: 'text.primary' }}>
          After a deploy or restart:
        </Box>{' '}
        {text}
      </span>
    </Box>
  );
}
