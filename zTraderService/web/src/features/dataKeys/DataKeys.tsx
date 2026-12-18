import Add from '@mui/icons-material/Add';
import Alert from '@mui/material/Alert';
import Box from '@mui/material/Box';
import Button from '@mui/material/Button';
import Chip from '@mui/material/Chip';
import Dialog from '@mui/material/Dialog';
import DialogActions from '@mui/material/DialogActions';
import DialogContent from '@mui/material/DialogContent';
import DialogTitle from '@mui/material/DialogTitle';
import MenuItem from '@mui/material/MenuItem';
import TextField from '@mui/material/TextField';
import { useQuery } from '@tanstack/react-query';
import { useState } from 'react';
import { dataKeysApi } from '../../api/dataKeys';
import { qk } from '../../api/queryKeys';
import type { CreatedDataKey, DataKey } from '../../api/types';
import { useDialogs, useNotify } from '../../components/dialogs/context';
import { ErrorState, LoadingState } from '../../components/States';
import { isSimulated, useAction } from '../../data/useAction';
import { dateTime } from '../../lib/format';
import { useCan } from '../auth/session';

const DAYS = [30, 90, 180, 365] as const;
const STATE_COLOR = {
  active: 'success',
  expired: 'default',
  revoked: 'error',
} as const;

function CreateDialog({
  open,
  onClose,
  onCreated,
}: {
  open: boolean;
  onClose: () => void;
  onCreated: (k: CreatedDataKey) => void;
}) {
  const [label, setLabel] = useState('');
  const [days, setDays] = useState<number>(90);
  const [problem, setProblem] = useState<string | null>(null);
  const create = useAction({
    fn: () => dataKeysApi.create({ label: label.trim(), expiresInDays: days }),
    invalidate: [qk.dataKeys],
    // the key is not written to the System log or a toast: only its label
    success: (k) =>
      `Data key "${k.label}" created: valid for ${String(days)} days`,
    failure: (m) => `Could not create the data key: ${m}`,
    onSuccess: (k) => {
      setLabel('');
      onClose();
      // the demo role gets a simulated answer: there is no key to show
      if (!isSimulated(k)) onCreated(k);
    },
  });
  return (
    <Dialog open={open} onClose={onClose} maxWidth="xs" fullWidth>
      <Box
        component="form"
        onSubmit={(e) => {
          e.preventDefault();
          const p = label.trim() ? null : 'Enter a label, e.g. the computer';
          setProblem(p);
          if (!p) create.mutate(undefined);
        }}
      >
        <DialogTitle>New data key</DialogTitle>
        <DialogContent
          sx={{ display: 'flex', flexDirection: 'column', gap: 2.5 }}
        >
          <TextField
            autoFocus
            label="Label"
            value={label}
            onChange={(e) => {
              setLabel(e.target.value);
            }}
            helperText="Which computer or tool will use it"
            slotProps={{ htmlInput: { maxLength: 60 } }}
          />
          <TextField
            select
            label="Valid for"
            value={days}
            onChange={(e) => {
              setDays(Number(e.target.value));
            }}
          >
            {DAYS.map((d) => (
              <MenuItem key={d} value={d}>
                {d} days
              </MenuItem>
            ))}
          </TextField>
          {problem ? (
            <Box sx={{ color: 'terminal.down', fontSize: 12 }} role="alert">
              {problem}
            </Box>
          ) : null}
        </DialogContent>
        <DialogActions>
          <Button color="inherit" onClick={onClose}>
            Cancel
          </Button>
          <Button type="submit" variant="contained" disabled={create.isPending}>
            Create key
          </Button>
        </DialogActions>
      </Box>
    </Dialog>
  );
}

/** the one time the key is on screen: it cannot be read again once this is closed */
function ShownOnce({
  made,
  onClose,
}: {
  made: CreatedDataKey;
  onClose: () => void;
}) {
  const notify = useNotify();
  return (
    <Dialog open maxWidth="sm" fullWidth aria-labelledby="zt-data-key-title">
      <DialogTitle id="zt-data-key-title">Data key “{made.label}”</DialogTitle>
      <DialogContent sx={{ display: 'flex', flexDirection: 'column', gap: 2 }}>
        <Alert severity="warning" variant="outlined">
          Copy the key now. It is shown this once and is not stored: after this
          window is closed only its first characters can be seen.
        </Alert>
        <TextField
          label="Key"
          value={made.key}
          multiline
          slotProps={{
            htmlInput: {
              readOnly: true,
              spellCheck: false,
              'aria-label': 'The data key',
            },
          }}
          sx={{ '& textarea': { fontFamily: 'monospace', fontSize: 12 } }}
        />
        <Box sx={{ color: 'text.secondary', fontSize: 12 }}>
          It reads the research data only (the trade log export, the reasons and
          reviews of orders, the cancelled orders, the “why no trade” tally, the
          round archive) and cannot change anything. For the pull tool, save it
          as the only line of <code>.local/data-key</code> in the repository and
          make the file readable by you alone (<code>chmod 600</code>).
        </Box>
      </DialogContent>
      <DialogActions>
        <Button
          onClick={() => {
            void navigator.clipboard.writeText(made.key).then(
              () => {
                notify('Key copied', 'success');
              },
              () => {
                notify('Could not copy: select the key and copy it', 'error');
              },
            );
          }}
        >
          Copy key
        </Button>
        <Button variant="contained" onClick={onClose}>
          I have saved it
        </Button>
      </DialogActions>
    </Dialog>
  );
}

/**
 * Settings, Data access keys (admin): read-only keys for the research routes, so the owner's own
 * computer can read the server's data for backtests. A key is shown once when it is created; the
 * list shows its first characters, when it was last used and when it expires. Revoking stops it
 * at once.
 */
export function DataKeys() {
  const isAdmin = useCan('admin');
  const dialogs = useDialogs();
  const [creating, setCreating] = useState(false);
  const [made, setMade] = useState<CreatedDataKey | null>(null);
  const q = useQuery({
    queryKey: qk.dataKeys,
    queryFn: ({ signal }) => dataKeysApi.list(signal),
    enabled: isAdmin,
  });
  const revoke = useAction({
    fn: (k: DataKey) => dataKeysApi.revoke(k.id),
    invalidate: [qk.dataKeys],
    success: (_r, k) => `Data key "${k.label}" revoked`,
    failure: (m) => `Could not revoke the data key: ${m}`,
  });

  if (!isAdmin)
    return (
      <Box sx={{ color: 'text.secondary', fontSize: 12 }}>
        Data access keys are managed by an admin.
      </Box>
    );
  if (q.isPending) return <LoadingState />;
  if (q.isError)
    return <ErrorState error={q.error} onRetry={() => void q.refetch()} />;
  const keys = q.data;

  return (
    <Box sx={{ display: 'flex', flexDirection: 'column', gap: 2 }}>
      <Box sx={{ color: 'text.secondary', fontSize: 12, maxWidth: 760 }}>
        A data key lets a program read the research data of this server: the
        trade log export, the reasons and reviews of orders, the cancelled
        orders, the “why no trade” tally and the round archive. It cannot place
        an order, start or stop the loop, change a setting, or read users or
        cTrader accounts. Sent as <code>Authorization: Bearer zt_data_…</code>.
      </Box>
      {keys.length ? (
        <Box
          component="table"
          aria-label="Data access keys"
          sx={{
            width: '100%',
            borderCollapse: 'collapse',
            fontSize: 12,
            '& th, & td': {
              textAlign: 'left',
              py: 1,
              pr: 2,
              borderBottom: 1,
              borderColor: 'divider',
            },
            '& th': { color: 'text.secondary', fontWeight: 500, fontSize: 11 },
          }}
        >
          <thead>
            <tr>
              <th>Label</th>
              <th>Key</th>
              <th>Created</th>
              <th>Last used</th>
              <th>Expires</th>
              <th>State</th>
              <th />
            </tr>
          </thead>
          <tbody>
            {keys.map((k) => (
              <tr key={k.id}>
                <td>
                  <b>{k.label}</b>
                </td>
                <td className="num">{k.prefix}</td>
                <td>
                  {dateTime(k.createdAt)}
                  {k.createdBy ? ` · ${k.createdBy}` : ''}
                </td>
                <td>{k.lastUsedAt ? dateTime(k.lastUsedAt) : 'never'}</td>
                <td>{dateTime(k.expiresAt)}</td>
                <td>
                  <Chip
                    size="small"
                    color={STATE_COLOR[k.state]}
                    variant={k.state === 'active' ? 'filled' : 'outlined'}
                    label={k.state}
                  />
                </td>
                <td>
                  {k.state === 'active' ? (
                    <Button
                      size="small"
                      color="error"
                      disabled={revoke.isPending}
                      aria-label={`Revoke ${k.label}`}
                      onClick={async () => {
                        const ok = await dialogs.confirm({
                          title: `Revoke “${k.label}”`,
                          message:
                            'The key stops working at once. Whatever uses it has to be given a new one.',
                          confirmLabel: 'Revoke',
                          tone: 'danger',
                        });
                        if (ok) revoke.mutate(k);
                      }}
                    >
                      Revoke
                    </Button>
                  ) : null}
                </td>
              </tr>
            ))}
          </tbody>
        </Box>
      ) : (
        <Box sx={{ color: 'text.secondary', fontSize: 12 }}>
          No data key yet.
        </Box>
      )}
      <Box>
        <Button
          startIcon={<Add />}
          variant="outlined"
          onClick={() => {
            setCreating(true);
          }}
        >
          Create key
        </Button>
      </Box>
      <CreateDialog
        open={creating}
        onClose={() => {
          setCreating(false);
        }}
        onCreated={setMade}
      />
      {made ? (
        <ShownOnce
          made={made}
          onClose={() => {
            setMade(null);
          }}
        />
      ) : null}
    </Box>
  );
}
