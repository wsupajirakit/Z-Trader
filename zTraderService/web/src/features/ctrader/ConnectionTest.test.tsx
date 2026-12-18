import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
import type { CtraderTestResult, CtraderTestStep } from '../../api/types';
import { baseRoutes, ctraderAccounts } from '../../test/fixtures';
import { json, stubFetch } from '../../test/fetchStub';
import { renderCard } from '../../test/renderWithProviders';
import { CtraderAccounts } from './CtraderAccounts';
import { testResultText } from './connectionTestText';

const TEST = 'POST /api/ctrader-accounts/environment/test';
const NAMES: CtraderTestStep['name'][] = [
  'connect',
  'application',
  'token',
  'account',
  'trader',
];
/** the steps of a test that failed at `at` (null = every step passed) */
const steps = (at: CtraderTestStep['name'] | null): CtraderTestStep[] => {
  const stop = at ? NAMES.indexOf(at) : NAMES.length;
  return NAMES.map((name, i) => ({
    name,
    ok: i < stop ? true : i === stop ? false : null,
    ms: i <= stop ? 40 + i : null,
    detail: i < stop ? `${name} done` : null,
  }));
};
const ACCOUNT = {
  label: 'Server environment',
  mode: 'DEMO',
  accountId: '•••4567',
};
const SUCCESS: CtraderTestResult = {
  ok: true,
  account: ACCOUNT,
  steps: steps(null),
  trader: {
    balance: 10250.5,
    currency: 'USD',
    leverage: 500,
    broker: 'Made-up Broker',
    live: false,
  },
  testedAt: '2026-12-18T09:00:00.000Z',
};
const failed = (
  at: CtraderTestStep['name'],
  code: string,
  message: string,
  todo: string[],
): CtraderTestResult => ({
  ok: false,
  account: ACCOUNT,
  steps: steps(at),
  error: { code, step: at, message, steps: todo },
  testedAt: '2026-12-18T09:00:00.000Z',
});

async function press() {
  const user = userEvent.setup();
  await user.click(
    await screen.findByRole('button', {
      name: 'Test connection of Server environment',
    }),
  );
  return user;
}
const stepStates = (dialog: HTMLElement) =>
  within(within(dialog).getByRole('list', { name: 'Steps of the test' }))
    .getAllByRole('listitem')
    .map((li) => li.getAttribute('aria-label'));

describe('Test connection', () => {
  it('shows that it is running, then a large success, the steps with a tick and the time each took, and the account details', async () => {
    let answer: (r: Response) => void = () => undefined;
    const calls = stubFetch({
      ...baseRoutes(),
      [TEST]: () =>
        new Promise<Response>((resolve) => {
          answer = resolve;
        }),
    });
    // an operator may press it: it changes nothing
    renderCard(<CtraderAccounts />, 'operator');
    await press();
    const dialog = await screen.findByRole('dialog', {
      name: 'Test connection: Server environment',
    });
    expect(within(dialog).getByRole('status')).toHaveTextContent(
      'Testing the connection…',
    );
    expect(dialog).toHaveTextContent('no token is renewed');
    expect(
      within(dialog).getByRole('button', { name: 'Close' }),
    ).toBeDisabled();

    answer(json(SUCCESS));
    expect(await within(dialog).findByText('Connection works')).toBeVisible();
    expect(dialog).toHaveTextContent(
      'Server environment · DEMO · account •••4567',
    );
    expect(stepStates(dialog)).toEqual([
      'Connect to cTrader: passed',
      'Application sign-in: passed',
      'The access token grants this account: passed',
      'Account sign-in: passed',
      'Account details: passed',
    ]);
    const list = within(dialog).getByRole('list', {
      name: 'Steps of the test',
    });
    expect(within(list).getByText('40 ms')).toBeVisible();
    expect(within(list).getByText('44 ms')).toBeVisible();
    const details = within(dialog).getByRole('table', {
      name: 'Account details',
    });
    expect(details).toHaveTextContent('Balance10,250.50 USD');
    expect(details).toHaveTextContent('Leverage1:500');
    expect(details).toHaveTextContent('BrokerMade-up Broker');
    expect(details).toHaveTextContent('KindDEMO');
    expect(within(dialog).queryByRole('alert')).toBeNull();
    const sent = calls.find((c) => c.url.endsWith('/environment/test'))!;
    expect(sent.method).toBe('POST');
  });

  it('a failure: a large "failed", a cross at the step that failed, the later ones not run, the reason in words and what to do, numbered', async () => {
    stubFetch({
      ...baseRoutes(),
      [TEST]: failed(
        'token',
        'CH_ACCESS_TOKEN_INVALID',
        'the access token is expired or was revoked: renew it',
        [
          'This test never renews a token: a renewal replaces the saved pair.',
          'Set ACCESS_TOKEN and REFRESH_TOKEN in the environment of the service, and restart it.',
          'Press "Test connection" again.',
        ],
      ),
    });
    renderCard(<CtraderAccounts />, 'admin');
    await press();
    const dialog = await screen.findByRole('dialog');
    expect(await within(dialog).findByText('Connection failed')).toBeVisible();
    expect(stepStates(dialog)).toEqual([
      'Connect to cTrader: passed',
      'Application sign-in: passed',
      'The access token grants this account: failed',
      'Account sign-in: not run',
      'Account details: not run',
    ]);
    const alert = within(dialog).getByRole('alert');
    expect(alert).toHaveTextContent(
      'the access token is expired or was revoked: renew it',
    );
    expect(alert).toHaveTextContent('code CH_ACCESS_TOKEN_INVALID');
    const todo = within(within(alert).getByRole('list', { name: 'What to do' }))
      .getAllByRole('listitem')
      .map((li) => li.textContent);
    expect(todo).toHaveLength(3);
    expect(todo[0]).toBe(
      'This test never renews a token: a renewal replaces the saved pair.',
    );
    expect(within(dialog).queryByRole('table')).toBeNull();
  });

  const failures: [string, CtraderTestResult, string][] = [
    [
      'a refused application',
      failed(
        'application',
        'CH_CLIENT_AUTH_FAILURE',
        'cTrader did not accept the application: the client id or the client secret is wrong, or the application is not active',
        ['Correct APP_ID / APP_SECRET in the environment of the service.'],
      ),
      'Application sign-in: failed',
    ],
    [
      'a token that does not grant the account',
      failed(
        'token',
        'ACCOUNT_NOT_GRANTED',
        'the access token does not grant this account: it grants 2 accounts, and this one is not among them',
        ['Check the account id.'],
      ),
      'The access token grants this account: failed',
    ],
    [
      'live where demo was saved',
      failed(
        'token',
        'WRONG_MODE',
        'cTrader says this account is LIVE, but it is saved as DEMO',
        ['Set CTRADER_ACCOUNT_MODE=LIVE.'],
      ),
      'The access token grants this account: failed',
    ],
    [
      'no answer in time',
      failed('connect', 'TIMEOUT', 'cTrader did not answer in time', [
        'Wait a minute and press "Test connection" again.',
      ]),
      'Connect to cTrader: failed',
    ],
  ];
  for (const [what, result, failedStep] of failures) {
    it(`${what}: the step, the reason and what to do`, async () => {
      stubFetch({ ...baseRoutes(), [TEST]: result });
      renderCard(<CtraderAccounts />, 'operator');
      await press();
      const dialog = await screen.findByRole('dialog');
      await within(dialog).findByText('Connection failed');
      expect(stepStates(dialog)).toContain(failedStep);
      const alert = within(dialog).getByRole('alert');
      expect(alert).toHaveTextContent(result.error!.message);
      expect(alert).toHaveTextContent(`code ${result.error!.code}`);
      expect(within(alert).getByText(result.error!.steps[0]!)).toBeVisible();
    });
  }

  it('a test that was not run (too many in a minute) says why and what to do', async () => {
    stubFetch({
      ...baseRoutes(),
      [TEST]: () =>
        json(
          {
            statusCode: 429,
            message:
              '"Server environment" was tested six times in the last minute',
            steps: ['Wait 42 seconds, then press "Test connection" again.'],
            retryAfterSec: 42,
          },
          429,
        ),
    });
    renderCard(<CtraderAccounts />, 'operator');
    await press();
    const dialog = await screen.findByRole('dialog');
    expect(
      await within(dialog).findByText('The test did not run'),
    ).toBeVisible();
    expect(dialog).toHaveTextContent('was tested six times in the last minute');
    expect(
      within(dialog).getByText(
        'Wait 42 seconds, then press "Test connection" again.',
      ),
    ).toBeVisible();
    expect(
      within(dialog).queryByRole('button', { name: 'Copy result' }),
    ).toBeNull();
  });

  it('every account has the button, saved ones too, and the result can be copied as text', async () => {
    stubFetch({
      ...baseRoutes(),
      'GET /api/ctrader-accounts': ctraderAccounts({
        accounts: [
          {
            id: '64b0000000000000000000a1',
            label: 'Second demo',
            mode: 'DEMO',
            accountId: 777,
            tokens: 'own',
            accessToken: { set: true, last4: '3333' },
            refreshToken: { set: true, last4: '4444' },
            application: 'server',
            clientId: { set: false, last4: null },
            clientSecret: { set: false },
            readable: true,
            expiresAt: null,
            refreshedAt: null,
            createdAt: null,
            createdBy: null,
            selected: false,
            running: false,
          },
        ],
      }),
      'POST /api/ctrader-accounts/64b0000000000000000000a1/test': {
        ...SUCCESS,
        account: { label: 'Second demo', mode: 'DEMO', accountId: '•••0777' },
      },
    });
    renderCard(<CtraderAccounts />, 'operator');
    const user = userEvent.setup();
    // after the set-up of the user: it puts a clipboard of its own in place
    const copiedTexts: string[] = [];
    const writeText = vi.fn((text: string) => {
      copiedTexts.push(text);
      return Promise.resolve();
    });
    Object.defineProperty(navigator, 'clipboard', {
      value: { writeText },
      configurable: true,
    });
    await user.click(
      await screen.findByRole('button', {
        name: 'Test connection of Second demo',
      }),
    );
    const dialog = await screen.findByRole('dialog', {
      name: 'Test connection: Second demo',
    });
    await within(dialog).findByText('Connection works');
    await user.click(
      within(dialog).getByRole('button', { name: 'Copy result' }),
    );
    await waitFor(() => {
      expect(writeText).toHaveBeenCalledTimes(1);
    });
    const copied = copiedTexts[0]!;
    expect(copied).toContain('cTrader connection test: SUCCESS');
    expect(copied).toContain('Account: Second demo (DEMO, •••0777)');
    expect(copied).toContain(
      '[ok] Application sign-in (41 ms): application done',
    );
    expect(copied).toContain('Balance: 10,250.50 USD');
    await user.click(within(dialog).getByRole('button', { name: 'Close' }));
    await waitFor(() => {
      expect(screen.queryByRole('dialog')).toBeNull();
    });
  });

  it('the copied text of a failure carries the reason and the numbered steps', () => {
    const text = testResultText(
      failed(
        'token',
        'WRONG_MODE',
        'cTrader says this account is LIVE, but it is saved as DEMO',
        ['Remove it.', 'Add it again as LIVE.'],
      ),
    );
    expect(text.split('\n')).toEqual([
      'cTrader connection test: FAILED',
      'Account: Server environment (DEMO, •••4567)',
      'Tested at: 2026-12-18T09:00:00.000Z',
      '',
      '[ok] Connect to cTrader (40 ms): connect done',
      '[ok] Application sign-in (41 ms): application done',
      '[FAILED] The access token grants this account (42 ms)',
      '[not run] Account sign-in',
      '[not run] Account details',
      '',
      'Reason: cTrader says this account is LIVE, but it is saved as DEMO (WRONG_MODE)',
      'What to do:',
      '1. Remove it.',
      '2. Add it again as LIVE.',
    ]);
  });
});
