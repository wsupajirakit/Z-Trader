import Cancel from '@mui/icons-material/Cancel';
import CheckCircle from '@mui/icons-material/CheckCircle';
import RadioButtonUnchecked from '@mui/icons-material/RadioButtonUnchecked';
import Box from '@mui/material/Box';
import Button from '@mui/material/Button';
import CircularProgress from '@mui/material/CircularProgress';
import Dialog from '@mui/material/Dialog';
import DialogActions from '@mui/material/DialogActions';
import DialogContent from '@mui/material/DialogContent';
import DialogTitle from '@mui/material/DialogTitle';
import type { CtraderTestResult, CtraderTestStep } from '../../api/types';
import { useNotify } from '../../components/dialogs/context';
import { isSimulated } from '../../data/useAction';
import type { Guidance } from './accountGuard';
import { STEP_TITLE, money, testResultText } from './connectionTestText';

/** a test that is running, has answered, or was refused before it ran */
export type ConnectionTestState =
  | { phase: 'running'; label: string }
  | { phase: 'done'; label: string; result: CtraderTestResult }
  | { phase: 'refused'; label: string; refused: Guidance };

function StepRow({ step }: { step: CtraderTestStep }) {
  const state =
    step.ok === true ? 'passed' : step.ok === false ? 'failed' : 'not run';
  return (
    <Box
      component="li"
      aria-label={`${STEP_TITLE[step.name]}: ${state}`}
      sx={{
        display: 'grid',
        gridTemplateColumns: '24px 1fr auto',
        columnGap: 1,
        alignItems: 'start',
        py: 0.75,
        borderBottom: 1,
        borderColor: 'divider',
        opacity: step.ok === null ? 0.55 : 1,
      }}
    >
      {step.ok === true ? (
        <CheckCircle fontSize="small" sx={{ color: 'terminal.up' }} />
      ) : step.ok === false ? (
        <Cancel fontSize="small" sx={{ color: 'terminal.down' }} />
      ) : (
        <RadioButtonUnchecked
          fontSize="small"
          sx={{ color: 'text.secondary' }}
        />
      )}
      <Box>
        <Box sx={{ fontSize: 13, fontWeight: 600 }}>
          {STEP_TITLE[step.name]}
        </Box>
        <Box sx={{ fontSize: 11, color: 'text.secondary' }}>
          {step.detail ?? (step.ok === null ? 'not run' : state)}
        </Box>
      </Box>
      <Box className="num" sx={{ fontSize: 11, color: 'text.secondary' }}>
        {step.ms != null && step.ok !== null ? `${String(step.ms)} ms` : ''}
      </Box>
    </Box>
  );
}

function Steps({ steps }: { steps: string[] }) {
  return (
    <Box
      component="ol"
      aria-label="What to do"
      sx={{ m: 0, mt: 0.5, pl: 2.5, fontSize: 12, '& li': { py: 0.25 } }}
    >
      {steps.map((s) => (
        <li key={s}>{s}</li>
      ))}
    </Box>
  );
}

function Header({ ok, title }: { ok: boolean; title: string }) {
  return (
    <Box
      role="status"
      sx={{
        display: 'flex',
        alignItems: 'center',
        gap: 1.5,
        p: 2,
        borderRadius: 1,
        color: ok ? 'terminal.up' : 'terminal.down',
        border: 1,
        borderColor: ok ? 'terminal.up' : 'terminal.down',
      }}
    >
      {ok ? <CheckCircle fontSize="large" /> : <Cancel fontSize="large" />}
      <Box sx={{ fontSize: 20, fontWeight: 700 }}>{title}</Box>
    </Box>
  );
}

/**
 * The window of "Test connection": a large success or failure, the steps as a checklist with the
 * time each took, the account details when it worked, and when it did not the reason in words with
 * what to do about it. Nothing in it is a secret, so the whole result can be copied as text.
 */
export function ConnectionTestDialog({
  state,
  onClose,
}: {
  state: ConnectionTestState;
  onClose: () => void;
}) {
  const notify = useNotify();
  const result = state.phase === 'done' ? state.result : null;
  // the demo role gets a simulated answer: nothing was tested
  const simulated = result !== null && isSimulated(result);
  const shown = result !== null && !simulated ? result : null;
  return (
    <Dialog
      open
      onClose={state.phase === 'running' ? undefined : onClose}
      maxWidth="sm"
      fullWidth
      aria-labelledby="zt-ctrader-test-title"
    >
      <DialogTitle id="zt-ctrader-test-title">
        Test connection: {state.label}
      </DialogTitle>
      <DialogContent sx={{ display: 'flex', flexDirection: 'column', gap: 2 }}>
        {state.phase === 'running' ? (
          <Box
            role="status"
            sx={{ display: 'flex', alignItems: 'center', gap: 2, py: 3 }}
          >
            <CircularProgress size={22} />
            <Box>
              <Box sx={{ fontWeight: 600 }}>Testing the connection…</Box>
              <Box sx={{ fontSize: 12, color: 'text.secondary' }}>
                Signing in to cTrader on a connection of its own. Nothing is
                changed and no token is renewed. It takes at most half a minute.
              </Box>
            </Box>
          </Box>
        ) : null}
        {state.phase === 'refused' ? (
          <>
            <Header ok={false} title="The test did not run" />
            <Box sx={{ fontSize: 13 }}>{state.refused.message}</Box>
            {state.refused.steps.length ? (
              <Box>
                <Box sx={{ fontSize: 12, color: 'text.secondary' }}>
                  What to do:
                </Box>
                <Steps steps={state.refused.steps} />
              </Box>
            ) : null}
          </>
        ) : null}
        {simulated ? (
          <Box sx={{ fontSize: 13 }}>
            Demo role: the test was simulated, nothing was sent to cTrader.
          </Box>
        ) : null}
        {shown ? (
          <>
            <Header
              ok={shown.ok}
              title={shown.ok ? 'Connection works' : 'Connection failed'}
            />
            <Box sx={{ fontSize: 12, color: 'text.secondary' }}>
              {shown.account.label} · {shown.account.mode}
              {shown.account.accountId
                ? ` · account ${shown.account.accountId}`
                : ''}
            </Box>
            <Box
              component="ul"
              aria-label="Steps of the test"
              sx={{ listStyle: 'none', m: 0, p: 0 }}
            >
              {shown.steps.map((s) => (
                <StepRow key={s.name} step={s} />
              ))}
            </Box>
            {shown.trader ? (
              <Box
                component="table"
                aria-label="Account details"
                sx={{
                  fontSize: 12,
                  borderCollapse: 'collapse',
                  '& th': {
                    textAlign: 'left',
                    color: 'text.secondary',
                    fontWeight: 500,
                    pr: 3,
                    py: 0.5,
                  },
                  '& td': { fontWeight: 600, py: 0.5 },
                }}
              >
                <tbody>
                  <tr>
                    <th>Balance</th>
                    <td className="num">
                      {shown.trader.balance == null
                        ? 'not known'
                        : money(shown.trader.balance)}
                      {shown.trader.currency ? ` ${shown.trader.currency}` : ''}
                    </td>
                  </tr>
                  <tr>
                    <th>Leverage</th>
                    <td className="num">
                      {shown.trader.leverage == null
                        ? 'not known'
                        : `1:${String(shown.trader.leverage)}`}
                    </td>
                  </tr>
                  <tr>
                    <th>Broker</th>
                    <td>{shown.trader.broker ?? 'not known'}</td>
                  </tr>
                  <tr>
                    <th>Kind</th>
                    <td>
                      {shown.trader.live == null
                        ? 'not known'
                        : shown.trader.live
                          ? 'LIVE'
                          : 'DEMO'}
                    </td>
                  </tr>
                </tbody>
              </Box>
            ) : null}
            {shown.error ? (
              <Box role="alert">
                <Box sx={{ fontSize: 13, color: 'terminal.down' }}>
                  {shown.error.message}
                </Box>
                <Box sx={{ fontSize: 11, color: 'text.secondary' }}>
                  code {shown.error.code}
                </Box>
                <Box sx={{ fontSize: 12, color: 'text.secondary', mt: 1 }}>
                  What to do:
                </Box>
                <Steps steps={shown.error.steps} />
              </Box>
            ) : null}
          </>
        ) : null}
      </DialogContent>
      <DialogActions>
        {shown ? (
          <Button
            onClick={() => {
              void navigator.clipboard.writeText(testResultText(shown)).then(
                () => {
                  notify('Result copied', 'success');
                },
                () => {
                  notify('Could not copy the result', 'error');
                },
              );
            }}
          >
            Copy result
          </Button>
        ) : null}
        <Button
          variant="contained"
          onClick={onClose}
          disabled={state.phase === 'running'}
        >
          Close
        </Button>
      </DialogActions>
    </Dialog>
  );
}
