import Box from '@mui/material/Box';
import type { ReactNode } from 'react';
import { useFold } from '../shell/terminalStore';
import { Fold } from './Fold';

/**
 * A titled group of controls inside a panel that folds away under its own bar, so a long panel
 * can be cut down to the groups in use. Open by default; what is folded is remembered under `id`
 * (unique in the app) with the other preferences of the terminal. `hint` is a line of small print
 * under the controls.
 */
export function FoldGroup({
  id,
  title,
  hint,
  children,
}: {
  id: string;
  title: string;
  hint?: ReactNode;
  children: ReactNode;
}) {
  const [open, toggle] = useFold(id);
  return (
    <Box component="section" aria-label={title} sx={{ mb: open ? 3 : 1 }}>
      <Fold
        id={`fold-${id.replace(/[^a-z0-9]+/gi, '-')}`}
        title={title}
        open={open}
        onToggle={toggle}
        bodySx={{ pt: 2 }}
      >
        {children}
        {hint ? (
          <Box sx={{ color: 'text.secondary', fontSize: 11, mt: 1 }}>
            {hint}
          </Box>
        ) : null}
      </Fold>
    </Box>
  );
}
