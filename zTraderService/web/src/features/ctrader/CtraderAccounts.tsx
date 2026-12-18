import Add from '@mui/icons-material/Add';
import Alert from '@mui/material/Alert';
import Box from '@mui/material/Box';
import Button from '@mui/material/Button';
import Chip from '@mui/material/Chip';
import Dialog from '@mui/material/Dialog';
import DialogActions from '@mui/material/DialogActions';
import DialogContent from '@mui/material/DialogContent';
import DialogTitle from '@mui/material/DialogTitle';
import FormControl from '@mui/material/FormControl';
import FormControlLabel from '@mui/material/FormControlLabel';
import FormHelperText from '@mui/material/FormHelperText';
import FormLabel from '@mui/material/FormLabel';
import MenuItem from '@mui/material/MenuItem';
import Radio from '@mui/material/Radio';
import RadioGroup from '@mui/material/RadioGroup';
import TextField from '@mui/material/TextField';
import { useQuery } from '@tanstack/react-query';
import { useState, type ReactNode } from 'react';
import { ApiError } from '../../api/client';
import { ctraderAccountsApi } from '../../api/ctraderAccounts';
import { qk } from '../../api/queryKeys';
import type {
  ActivateCtraderAccountRequest,
  CtraderAccounts as AccountsView,
  CtraderActivateResult,
  CtraderMode,
  CtraderSavedAccount,
} from '../../api/types';
import { useDialogs } from '../../components/dialogs/context';
import { ErrorState, LoadingState } from '../../components/States';
import { useAction } from '../../data/useAction';
import { dateTime } from '../../lib/format';
import { useCan } from '../auth/session';

const ENVIRONMENT = 'environment';
const INVALIDATE = [
  qk.ctraderAccounts,
  qk.dashboard.status,
  qk.account,
] as const;

/** one row of the list: the account of the environment, or one saved in the app */
interface Row {
  key: string;
  label: string;
  mode: CtraderMode;
  accountId: number | null;
  selected: boolean;
  running: boolean;
  saved: CtraderSavedAccount | null;
}

function rowsOf(view: AccountsView): Row[] {
  return [
    {
      key: ENVIRONMENT,
      label: view.environment.label,
      mode: view.environment.mode,
      accountId: view.environment.accountId,
      selected: view.environment.selected,
      running: view.environment.running,
      saved: null,
    },
    ...view.accounts.map((a) => ({
      key: a.id,
      label: a.label,
      mode: a.mode,
      accountId: a.accountId,
      selected: a.selected,
      running: a.running,
      saved: a,
    })),
  ];
}

/** what the server refused with: the things it could not check */
function uncheckedOf(e: unknown): string[] | null {
  if (!(e instanceof ApiError) || e.status !== 409) return null;
  const list = (e.body as { unchecked?: unknown } | null)?.unchecked;
  return Array.isArray(list) && list.length
    ? list.filter((x): x is string => typeof x === 'string')
    : null;
}

function tokensText(a: CtraderSavedAccount | null): ReactNode {
  if (!a) return 'the server’s tokens (environment)';
  if (a.tokens === 'server') return 'the server’s tokens';
  if (!a.readable)
    return (
      <Box component="span" sx={{ color: 'terminal.down' }}>
        cannot be read: enter them again
      </Box>
    );
  const tail = (last4: string | null) => (last4 ? `…${last4}` : 'set');
  return (
    <>
      its own · access {tail(a.accessToken.last4)} ·{' '}
      {a.refreshToken.set ? (
        `refresh ${tail(a.refreshToken.last4)}`
      ) : (
        <Box component="span" sx={{ color: 'warning.main' }}>
          no refresh token: it cannot renew
        </Box>
      )}
      {a.expiresAt ? ` · valid until ${dateTime(a.expiresAt)}` : ''}
    </>
  );
}

/** which Open API application a row signs in under: the server's (with the end of APP_ID) or its own */
function applicationText(
  a: CtraderSavedAccount | null,
  server: ServerApplication,
): ReactNode {
  if (a?.application === 'own')
    return `its own${a.clientId.last4 ? ` (…${a.clientId.last4})` : ''}`;
  if (!server.available)
    return (
      <Box component="span" sx={{ color: 'warning.main' }}>
        the server’s: not set on this server
      </Box>
    );
  return `the server’s (${serverApplicationText(server)})`;
}

/** a write-only field for a token: what was typed is never shown and never comes back from the server */
function SecretField({
  label,
  value,
  onChange,
  helperText,
}: {
  label: string;
  value: string;
  onChange: (v: string) => void;
  helperText?: string;
}) {
  return (
    <TextField
      label={label}
      type="password"
      value={value}
      onChange={(e) => {
        onChange(e.target.value);
      }}
      helperText={helperText}
      autoComplete="off"
      slotProps={{
        htmlInput: {
          autoCapitalize: 'none',
          spellCheck: false,
          'data-lpignore': 'true',
        },
      }}
    />
  );
}

const TOKEN_HINT =
  'Leave both token fields empty when this account is under the same cTrader login as the server’s: it then signs in with the server’s tokens, under the server’s application. Tokens belong to the application that issued them.';

type ServerApplication = AccountsView['serverApplication'];
type AppChoice = 'server' | 'own';

/** "APP_ID …0077", or that the server has none */
function serverApplicationText(app: ServerApplication): string {
  if (!app.available) return 'not set on this server';
  return app.clientIdLast4 ? `APP_ID …${app.clientIdLast4}` : 'APP_ID';
}

function AccountDialog({
  editing,
  serverApplication,
  open,
  onClose,
}: {
  /** the saved account being changed; null = a new one */
  editing: CtraderSavedAccount | null;
  serverApplication: ServerApplication;
  open: boolean;
  onClose: () => void;
}) {
  const [label, setLabel] = useState(editing?.label ?? '');
  const [mode, setMode] = useState<CtraderMode>(editing?.mode ?? 'DEMO');
  const [accountId, setAccountId] = useState(
    editing ? String(editing.accountId) : '',
  );
  const [accessToken, setAccessToken] = useState('');
  const [refreshToken, setRefreshToken] = useState('');
  // the server's application unless the account has its own, or the server has none to offer
  const had: AppChoice | null = editing ? editing.application : null;
  const [application, setApplication] = useState<AppChoice>(
    had ?? (serverApplication.available ? 'server' : 'own'),
  );
  const [clientId, setClientId] = useState('');
  const [clientSecret, setClientSecret] = useState('');
  const [problem, setProblem] = useState<string | null>(null);
  /** the account this service started with: its application is fixed until the service stops */
  const fixed = editing?.running === true;
  const typed = {
    access: accessToken.trim(),
    refresh: refreshToken.trim(),
    id: clientId.trim(),
    secret: clientSecret.trim(),
  };
  const done = () => {
    // what was typed does not stay in the page once it was sent
    setAccessToken('');
    setRefreshToken('');
    setClientId('');
    setClientSecret('');
    onClose();
  };
  /** what the request says about the application: nothing when it stays as it is */
  const applicationPart = (): {
    application?: AppChoice;
    clientId?: string;
    clientSecret?: string;
    useServerTokens?: boolean;
  } => {
    if (application === 'own') {
      return {
        ...(typed.id ? { clientId: typed.id } : {}),
        ...(typed.secret ? { clientSecret: typed.secret } : {}),
      };
    }
    // back to the server's application: with tokens issued to it, or with the server's own tokens
    if (had === 'own')
      return {
        application: 'server',
        ...(typed.access ? {} : { useServerTokens: true }),
      };
    return {};
  };
  const save = useAction({
    fn: () => {
      const tokens = {
        ...(typed.access ? { accessToken: typed.access } : {}),
        ...(typed.refresh ? { refreshToken: typed.refresh } : {}),
      };
      if (editing) {
        return ctraderAccountsApi.update(editing.id, {
          ...(label.trim() !== editing.label ? { label: label.trim() } : {}),
          ...tokens,
          ...applicationPart(),
        });
      }
      return ctraderAccountsApi.create({
        label: label.trim(),
        mode,
        accountId: Number(accountId),
        ...tokens,
        ...applicationPart(),
      });
    },
    invalidate: INVALIDATE,
    success: (a) =>
      editing
        ? `cTrader account "${a.label}" changed`
        : `cTrader account "${a.label}" (${a.mode}) saved: select it to use it`,
    failure: (m) => `Could not save the cTrader account: ${m}`,
    onSuccess: done,
  });
  const check = (): string | null => {
    if (!label.trim()) return 'Enter a label';
    if (!editing && !/^[1-9]\d{0,15}$/.test(accountId.trim()))
      return 'Enter the account id: digits only';
    if (typed.refresh && !typed.access)
      return 'A refresh token needs its access token';
    if (application === 'own') {
      const entering = had !== 'own' || !!typed.id;
      // a new application is its client id and its secret, with the tokens it issued
      if (entering && (!typed.id || !typed.secret))
        return 'Enter the client id and the client secret of the application';
      if (entering && !typed.access)
        return 'Enter the tokens issued to this application: the server’s tokens belong to the server’s application';
    } else if (!serverApplication.available && had !== 'server') {
      return 'This server has no application of its own: enter the application of the account';
    }
    if (
      label.trim() === editing?.label &&
      !typed.access &&
      !typed.refresh &&
      !typed.id &&
      !typed.secret &&
      application === had
    )
      return 'Nothing to change';
    return null;
  };
  return (
    <Dialog open={open} onClose={done} maxWidth="xs" fullWidth>
      <Box
        component="form"
        autoComplete="off"
        onSubmit={(e) => {
          e.preventDefault();
          const p = check();
          setProblem(p);
          if (!p) save.mutate(undefined);
        }}
      >
        <DialogTitle>
          {editing ? `Change "${editing.label}"` : 'Add a cTrader account'}
        </DialogTitle>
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
            slotProps={{ htmlInput: { maxLength: 60 } }}
          />
          {editing ? null : (
            <>
              <TextField
                select
                label="Mode"
                value={mode}
                onChange={(e) => {
                  setMode(e.target.value as CtraderMode);
                }}
              >
                <MenuItem value="DEMO">DEMO</MenuItem>
                <MenuItem value="LIVE">LIVE (real money)</MenuItem>
              </TextField>
              <TextField
                label="Account id"
                value={accountId}
                onChange={(e) => {
                  setAccountId(e.target.value);
                }}
                helperText="The cTrader id of the trading account (ctidTraderAccountId), not its login number"
                slotProps={{
                  htmlInput: { inputMode: 'numeric', autoComplete: 'off' },
                }}
              />
            </>
          )}
          <FormControl disabled={fixed}>
            <FormLabel id="zt-ctrader-application" sx={{ fontSize: 12 }}>
              cTrader Open API application
            </FormLabel>
            <RadioGroup
              aria-labelledby="zt-ctrader-application"
              value={application}
              onChange={(e) => {
                setApplication(e.target.value as AppChoice);
              }}
            >
              <FormControlLabel
                value="server"
                control={<Radio size="small" />}
                disabled={
                  fixed || (!serverApplication.available && had !== 'server')
                }
                label={`From the server’s environment (${serverApplicationText(serverApplication)})`}
              />
              <FormControlLabel
                value="own"
                control={<Radio size="small" />}
                label={
                  had === 'own' && editing?.clientId.last4
                    ? `Enter my own (now …${editing.clientId.last4})`
                    : 'Enter my own'
                }
              />
            </RadioGroup>
            {fixed ? (
              <FormHelperText>
                This is the account the service started with: its application is
                fixed until the service stops. Select another account and
                restart to change it.
              </FormHelperText>
            ) : null}
          </FormControl>
          {application === 'own' && !fixed ? (
            <>
              <TextField
                label={had === 'own' ? 'New client id' : 'Client id'}
                value={clientId}
                onChange={(e) => {
                  setClientId(e.target.value);
                }}
                helperText={
                  had === 'own'
                    ? 'Leave empty to keep the application it has. Another client id is another application: enter its tokens too.'
                    : 'Of the application registered at cTrader Open API'
                }
                slotProps={{
                  htmlInput: {
                    autoCapitalize: 'none',
                    spellCheck: false,
                    autoComplete: 'off',
                  },
                }}
              />
              <SecretField
                label={had === 'own' ? 'New client secret' : 'Client secret'}
                value={clientSecret}
                onChange={setClientSecret}
                helperText="Stored encrypted and never shown again."
              />
            </>
          ) : null}
          <SecretField
            label={editing ? 'New access token' : 'Access token'}
            value={accessToken}
            onChange={setAccessToken}
          />
          <SecretField
            label={editing ? 'New refresh token' : 'Refresh token'}
            value={refreshToken}
            onChange={setRefreshToken}
            helperText={
              editing
                ? 'Entering an access token replaces both tokens. They are stored encrypted and never shown again.'
                : 'Stored encrypted and never shown again.'
            }
          />
          <Box sx={{ color: 'text.secondary', fontSize: 11 }}>
            {application === 'own'
              ? 'An account with its own application needs its own tokens, issued to that application.'
              : had === 'own'
                ? 'Back to the server’s application: enter tokens issued to it, or leave the token fields empty to sign in with the server’s tokens.'
                : editing
                  ? 'Tokens belong to the application that issued them.'
                  : TOKEN_HINT}
          </Box>
          {problem ? (
            <Box sx={{ color: 'terminal.down', fontSize: 12 }} role="alert">
              {problem}
            </Box>
          ) : null}
        </DialogContent>
        <DialogActions>
          <Button color="inherit" onClick={done}>
            Cancel
          </Button>
          <Button type="submit" variant="contained" disabled={save.isPending}>
            {editing ? 'Save changes' : 'Save account'}
          </Button>
        </DialogActions>
      </Box>
    </Dialog>
  );
}

/**
 * Settings, cTrader account: which account the service signs in with. The account of the server's
 * environment comes first; accounts saved here (demo or real) follow. One is selected at a time.
 * Reading needs operator; adding, changing, selecting and removing need admin. Tokens are
 * write-only: the server never sends one back, only whether it is set and its last four characters.
 * Each account signs in under the server's Open API application (APP_ID, the default) or under one
 * of its own, entered here; the list says which, and a client secret is never shown.
 */
export function CtraderAccounts() {
  const canRead = useCan('operator');
  const canChange = useCan('admin');
  const dialogs = useDialogs();
  const [dialog, setDialog] = useState<{
    editing: CtraderSavedAccount | null;
    n: number;
  } | null>(null);
  const q = useQuery({
    queryKey: qk.ctraderAccounts,
    queryFn: ({ signal }) => ctraderAccountsApi.list(signal),
    enabled: canRead,
  });

  const select = useAction({
    fn: async (v: { row: Row }): Promise<CtraderActivateResult | null> => {
      const body: ActivateCtraderAccountRequest = {
        target: v.row.key,
        // typed by the admin in the dialog that led here
        ...(v.row.saved?.mode === 'LIVE' ? { confirm: 'LIVE' } : {}),
      };
      try {
        return await ctraderAccountsApi.activate(body);
      } catch (e) {
        const unchecked = uncheckedOf(e);
        if (!unchecked) throw e;
        const ok = await dialogs.confirm({
          title: 'Not everything could be checked',
          message:
            'The account can be changed all the same. What was not checked:',
          details: (
            <Box component="ul" sx={{ m: 0, pl: 2.5, fontSize: 12 }}>
              {unchecked.map((u) => (
                <li key={u}>{u}</li>
              ))}
            </Box>
          ),
          confirmLabel: 'Change the account anyway',
          tone: 'danger',
        });
        if (!ok) return null;
        return ctraderAccountsApi.activate({
          ...body,
          acknowledgeUnchecked: true,
        });
      }
    },
    invalidate: INVALIDATE,
    success: (r, v) =>
      !r
        ? null
        : r.restartRequired
          ? `cTrader account "${v.row.label}" (${v.row.mode}) selected: restart the service to sign in with it`
          : `cTrader account "${v.row.label}" (${v.row.mode}) selected`,
    failure: (m) => `The cTrader account was not changed: ${m}`,
  });
  const remove = useAction({
    fn: (v: { row: Row }) => ctraderAccountsApi.remove(v.row.key),
    invalidate: INVALIDATE,
    success: (_r, v) => `cTrader account "${v.row.label}" removed`,
    failure: (m) => `Could not remove the cTrader account: ${m}`,
  });

  if (!canRead)
    return (
      <Box sx={{ color: 'text.secondary', fontSize: 12 }}>
        The cTrader accounts are shown to operators and admins.
      </Box>
    );
  if (q.isPending) return <LoadingState />;
  if (q.isError)
    return <ErrorState error={q.error} onRetry={() => void q.refetch()} />;
  const view = q.data;
  const rows = rowsOf(view);
  const selected = rows.find((r) => r.selected);

  const use = async (row: Row) => {
    const live = row.mode === 'LIVE' && row.saved !== null;
    const ok = await dialogs.confirm({
      title: live
        ? `Use the LIVE account "${row.label}"`
        : `Use "${row.label}"`,
      message: live ? (
        <>
          <b>{row.label}</b> is a <b>LIVE</b> account: after the restart the bot
          trades real money on it.
        </>
      ) : (
        <>
          The service will sign in with <b>{row.label}</b> ({row.mode}).
        </>
      ),
      details: (
        <Box component="ul" sx={{ m: 0, pl: 2.5, fontSize: 12 }}>
          <li>
            The service signs out of cTrader now and signs in with this account
            after it is restarted.
          </li>
          <li>The loop stays off until you start it.</li>
          <li>
            The risk settings stay as they are for every account: check them
            before you start the loop.
          </li>
        </Box>
      ),
      confirmLabel: 'Use this account',
      tone: live ? 'danger' : 'primary',
      ...(live ? { requireText: 'LIVE' } : {}),
    });
    if (ok) select.mutate({ row });
  };

  return (
    <Box sx={{ display: 'flex', flexDirection: 'column', gap: 2 }}>
      {view.restartRequired ? (
        <Alert severity="warning" variant="outlined">
          <b>Restart the service</b> to sign in with{' '}
          <b>
            {selected?.label ?? 'the selected account'}
            {selected ? ` (${selected.mode})` : ''}
          </b>
          . Until then it is signed out of cTrader: no prices, no orders, and
          the loop stays off.
        </Alert>
      ) : view.signIn.held ? (
        <Alert severity="error" variant="outlined">
          The service is not signing in to cTrader: {view.signIn.held}
        </Alert>
      ) : null}
      <Box
        component="table"
        aria-label="cTrader accounts"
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
            verticalAlign: 'middle',
          },
          '& th': { color: 'text.secondary', fontWeight: 500, fontSize: 11 },
        }}
      >
        <thead>
          <tr>
            <th>Account</th>
            <th>Mode</th>
            <th>Account id</th>
            <th>Signs in with</th>
            <th>Application</th>
            <th />
          </tr>
        </thead>
        <tbody>
          {rows.map((row) => (
            <tr key={row.key}>
              <td>
                <Box
                  sx={{
                    display: 'flex',
                    alignItems: 'center',
                    gap: 1,
                    flexWrap: 'wrap',
                  }}
                >
                  <b>{row.label}</b>
                  {row.saved ? null : (
                    <Chip size="small" variant="outlined" label="environment" />
                  )}
                  {row.selected ? (
                    <Chip
                      size="small"
                      color="success"
                      label={
                        view.restartRequired
                          ? 'selected · after restart'
                          : 'in use'
                      }
                    />
                  ) : null}
                  {row.running && !row.selected ? (
                    <Chip
                      size="small"
                      variant="outlined"
                      label="signed out · until restart"
                    />
                  ) : null}
                </Box>
              </td>
              <td>
                <Chip
                  size="small"
                  color={row.mode === 'LIVE' ? 'error' : 'default'}
                  label={row.mode}
                />
              </td>
              <td className="num">{row.accountId ?? 'not set'}</td>
              <td>{tokensText(row.saved)}</td>
              <td>{applicationText(row.saved, view.serverApplication)}</td>
              <td>
                {canChange ? (
                  <Box
                    sx={{ display: 'flex', gap: 1, justifyContent: 'flex-end' }}
                  >
                    {row.selected ? null : (
                      <Button
                        size="small"
                        variant="outlined"
                        disabled={
                          select.isPending ||
                          (row.saved !== null && !row.saved.readable)
                        }
                        onClick={() => void use(row)}
                        aria-label={`Use ${row.label}`}
                      >
                        Use this account
                      </Button>
                    )}
                    {row.saved ? (
                      <>
                        <Button
                          size="small"
                          color="inherit"
                          onClick={() => {
                            setDialog((d) => ({
                              editing: row.saved,
                              n: (d?.n ?? 0) + 1,
                            }));
                          }}
                          aria-label={`Change ${row.label}`}
                        >
                          Change
                        </Button>
                        <Button
                          size="small"
                          color="error"
                          disabled={
                            row.selected || row.running || remove.isPending
                          }
                          onClick={async () => {
                            const ok = await dialogs.confirm({
                              title: `Remove "${row.label}"`,
                              message:
                                'The account and its saved tokens are removed from the app. Its trades stay in the trade log.',
                              confirmLabel: 'Remove',
                              tone: 'danger',
                            });
                            if (ok) remove.mutate({ row });
                          }}
                          aria-label={`Remove ${row.label}`}
                        >
                          Remove
                        </Button>
                      </>
                    ) : null}
                  </Box>
                ) : null}
              </td>
            </tr>
          ))}
        </tbody>
      </Box>
      <Box
        sx={{
          display: 'flex',
          alignItems: 'center',
          gap: 2,
          flexWrap: 'wrap',
        }}
      >
        {canChange ? (
          <Button
            startIcon={<Add />}
            variant="outlined"
            onClick={() => {
              setDialog((d) => ({ editing: null, n: (d?.n ?? 0) + 1 }));
            }}
          >
            Add account
          </Button>
        ) : (
          <Box sx={{ color: 'text.secondary', fontSize: 11 }}>
            Only an admin can add, change or select an account.
          </Box>
        )}
        <Box sx={{ color: 'text.secondary', fontSize: 11, flex: 1 }}>
          One account is in use at a time. A change needs the loop off and no
          waiting order or bot position on the account in use; it takes effect
          when the service is restarted.
        </Box>
      </Box>
      {dialog ? (
        <AccountDialog
          key={dialog.n}
          editing={dialog.editing}
          serverApplication={view.serverApplication}
          open
          onClose={() => {
            setDialog(null);
          }}
        />
      ) : null}
    </Box>
  );
}
