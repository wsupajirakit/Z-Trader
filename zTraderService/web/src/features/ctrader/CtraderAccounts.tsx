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
import { guardAccountForm, guidanceOf, type Guidance } from './accountGuard';
import {
  ConnectionTestDialog,
  type ConnectionTestState,
} from './ConnectionTest';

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

/** steps as a numbered list: what to do, in order */
function Steps({ steps, label }: { steps: string[]; label?: string }) {
  if (!steps.length) return null;
  return (
    <Box
      component="ol"
      aria-label={label ?? 'What to do'}
      sx={{ m: 0, mt: 0.5, pl: 2.5, fontSize: 12, '& li': { py: 0.25 } }}
    >
      {steps.map((step) => (
        <li key={step}>{step}</li>
      ))}
    </Box>
  );
}

/** a refusal, of the form itself or of the server: what is wrong, then what to do */
function Refusal({ refused }: { refused: Guidance }) {
  return (
    <Box role="alert" sx={{ fontSize: 12 }}>
      <Box sx={{ color: 'terminal.down' }}>{refused.message}</Box>
      {refused.steps.length ? (
        <>
          <Box sx={{ color: 'text.secondary', mt: 1 }}>What to do:</Box>
          <Steps steps={refused.steps} />
        </>
      ) : null}
    </Box>
  );
}

/** what a change that worked leaves to do; shown on the panel until the next change or until closed */
interface Notice {
  title: string;
  steps: string[];
}

/** a refusal of the server as a Guidance (null for anything that is not an answer of the server) */
function refusedBy(e: unknown): Guidance | null {
  return e instanceof ApiError ? guidanceOf(e.body, e.message) : null;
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
  onSaved,
}: {
  /** the saved account being changed; null = a new one */
  editing: CtraderSavedAccount | null;
  serverApplication: ServerApplication;
  open: boolean;
  onClose: () => void;
  /** a change that worked, with what is left to do */
  onSaved: (notice: Notice) => void;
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
  const [problem, setProblem] = useState<Guidance | null>(null);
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
    fn: async () => {
      const tokens = {
        ...(typed.access ? { accessToken: typed.access } : {}),
        ...(typed.refresh ? { refreshToken: typed.refresh } : {}),
      };
      try {
        if (editing) {
          return await ctraderAccountsApi.update(editing.id, {
            ...(label.trim() !== editing.label ? { label: label.trim() } : {}),
            ...tokens,
            ...applicationPart(),
          });
        }
        return await ctraderAccountsApi.create({
          label: label.trim(),
          mode,
          accountId: Number(accountId),
          ...tokens,
          ...applicationPart(),
        });
      } catch (e) {
        // what the server refused stays in the form with its steps; the toast alone would vanish
        const refused = refusedBy(e);
        if (refused) setProblem(refused);
        throw e;
      }
    },
    invalidate: INVALIDATE,
    success: (a) =>
      editing
        ? `cTrader account "${a.label}" changed`
        : `cTrader account "${a.label}" (${a.mode}) saved: select it to use it`,
    failure: (m) => `Could not save the cTrader account: ${m}`,
    onSuccess: (a) => {
      const steps = a.next ?? [];
      onSaved({
        title: editing
          ? `"${a.label}" was changed.${steps.length ? '' : ' Nothing more to do.'}`
          : `"${a.label}" (${a.mode}) was saved. To use it:`,
        steps,
      });
      done();
    },
  });
  const check = (): Guidance | null =>
    guardAccountForm({
      editing: !!editing,
      label,
      labelBefore: editing?.label,
      accountId,
      accessToken,
      refreshToken,
      application,
      applicationBefore: had,
      clientId,
      clientSecret,
      serverApplicationAvailable: serverApplication.available,
    });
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
          {problem ? <Refusal refused={problem} /> : null}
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
  const [notice, setNotice] = useState<Notice | null>(null);
  const [testing, setTesting] = useState<ConnectionTestState | null>(null);
  /** "Test connection": the window opens at once and shows the result, or why the test did not run */
  const test = async (row: Row) => {
    setTesting({ phase: 'running', label: row.label });
    try {
      const result = await ctraderAccountsApi.test(row.key);
      setTesting({ phase: 'done', label: row.label, result });
    } catch (e) {
      setTesting({
        phase: 'refused',
        label: row.label,
        refused: refusedBy(e) ?? {
          message: e instanceof Error ? e.message : 'The server did not answer',
          steps: [],
        },
      });
    }
  };
  /** a refusal of a selection or a removal: shown in a window with its steps, not in a toast that goes */
  const explain = async (title: string, e: unknown): Promise<boolean> => {
    const refused = refusedBy(e);
    if (!refused) return false;
    await dialogs.alert(
      title,
      <>
        <Box>{refused.message}</Box>
        {refused.steps.length ? (
          <>
            <Box sx={{ color: 'text.secondary', mt: 2 }}>What to do:</Box>
            <Steps steps={refused.steps} />
          </>
        ) : null}
      </>,
    );
    return true;
  };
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
      const refusedTitle = `"${v.row.label}" was not selected`;
      try {
        return await ctraderAccountsApi.activate(body);
      } catch (e) {
        const unchecked = uncheckedOf(e);
        if (!unchecked) {
          if (await explain(refusedTitle, e)) return null;
          throw e;
        }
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
        try {
          return await ctraderAccountsApi.activate({
            ...body,
            acknowledgeUnchecked: true,
          });
        } catch (again) {
          if (await explain(refusedTitle, again)) return null;
          throw again;
        }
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
    onSuccess: (r, v) => {
      if (!r?.changed) return;
      const steps = r.next ?? [];
      setNotice({
        title: r.restartRequired
          ? `"${v.row.label}" (${v.row.mode}) is selected. What is left to do:`
          : `"${v.row.label}" (${v.row.mode}) is selected again and the service signs in by itself.`,
        // while a restart is due the panel shows the steps itself, from the server, until it is done
        steps: r.restartRequired ? [] : steps,
      });
    },
  });
  const remove = useAction({
    fn: async (v: { row: Row }) => {
      try {
        return await ctraderAccountsApi.remove(v.row.key);
      } catch (e) {
        if (await explain(`"${v.row.label}" was not removed`, e)) return null;
        throw e;
      }
    },
    invalidate: INVALIDATE,
    success: (r, v) => (r ? `cTrader account "${v.row.label}" removed` : null),
    failure: (m) => `Could not remove the cTrader account: ${m}`,
    onSuccess: (r, v) => {
      if (r)
        setNotice({
          title: `"${v.row.label}" was removed. Nothing more to do.`,
          steps: [],
        });
    },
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
          <Steps
            steps={view.pendingSteps ?? view.signIn.steps ?? []}
            label="What is left to do"
          />
        </Alert>
      ) : view.signIn.held ? (
        <Alert severity="error" variant="outlined">
          The service is not signing in to cTrader: {view.signIn.held}
          <Steps steps={view.signIn.steps ?? []} />
        </Alert>
      ) : null}
      {notice && !(view.restartRequired && !notice.steps.length) ? (
        <Alert
          severity="success"
          variant="outlined"
          onClose={() => {
            setNotice(null);
          }}
        >
          {notice.title}
          <Steps steps={notice.steps} label="What is left to do" />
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
                  {row.selected && view.restartRequired ? (
                    <Box
                      component="span"
                      sx={{ color: 'text.secondary', fontSize: 11 }}
                    >
                      next: restart the service, then press Start on the Bot
                      page
                    </Box>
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
                <Box
                  sx={{ display: 'flex', gap: 1, justifyContent: 'flex-end' }}
                >
                  <Button
                    size="small"
                    color="inherit"
                    disabled={testing?.phase === 'running'}
                    onClick={() => void test(row)}
                    aria-label={`Test connection of ${row.label}`}
                  >
                    Test connection
                  </Button>
                  {canChange ? (
                    <>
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
                    </>
                  ) : null}
                </Box>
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
      {testing ? (
        <ConnectionTestDialog
          state={testing}
          onClose={() => {
            setTesting(null);
          }}
        />
      ) : null}
      {dialog ? (
        <AccountDialog
          key={dialog.n}
          editing={dialog.editing}
          serverApplication={view.serverApplication}
          onSaved={setNotice}
          open
          onClose={() => {
            setDialog(null);
          }}
        />
      ) : null}
    </Box>
  );
}
