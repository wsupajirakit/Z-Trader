import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';
import { setCsrfToken } from '../../api/client';
import type { CtraderSavedAccount } from '../../api/types';
import { baseRoutes, ctraderAccounts } from '../../test/fixtures';
import { json, stubFetch } from '../../test/fetchStub';
import { renderCard } from '../../test/renderWithProviders';
import { CtraderAccounts } from './CtraderAccounts';

function saved(over: Partial<CtraderSavedAccount> = {}): CtraderSavedAccount {
  return {
    id: '64b0000000000000000000a1',
    label: 'Second demo',
    mode: 'DEMO',
    accountId: 777,
    tokens: 'own',
    accessToken: { set: true, last4: '3333' },
    refreshToken: { set: true, last4: '4444' },
    readable: true,
    expiresAt: null,
    refreshedAt: null,
    createdAt: '2026-12-18T05:00:00.000Z',
    createdBy: 'root',
    selected: false,
    running: false,
    ...over,
  };
}
const REAL = saved({
  id: '64b0000000000000000000a2',
  label: 'Real account',
  mode: 'LIVE',
  accountId: 888,
});

const rowOf = async (label: string) =>
  (await screen.findByText(label)).closest('tr')!;

describe('Settings, cTrader account', () => {
  it('lists the account of the environment first, marked, with its mode, then the saved ones; tokens show as their last four only', async () => {
    stubFetch({
      ...baseRoutes(),
      'GET /api/ctrader-accounts': ctraderAccounts({
        accounts: [saved(), REAL],
      }),
    });
    renderCard(<CtraderAccounts />, 'admin');
    const table = await screen.findByRole('table', {
      name: 'cTrader accounts',
    });
    const rows = within(table).getAllByRole('row').slice(1);
    expect(rows).toHaveLength(3);
    expect(within(rows[0]!).getByText('Server environment')).toBeVisible();
    expect(within(rows[0]!).getByText('environment')).toBeVisible();
    expect(within(rows[0]!).getByText('in use')).toBeVisible();
    expect(within(rows[0]!).getByText('DEMO')).toBeVisible();
    expect(within(rows[0]!).getByText('1234567')).toBeVisible();
    // the one in use offers no "use" button; the others do
    expect(
      within(rows[0]!).queryByRole('button', { name: /^Use / }),
    ).toBeNull();
    expect(within(rows[1]!).getByText('Second demo')).toBeVisible();
    expect(
      within(rows[1]!).getByText(/its own · access …3333 · refresh …4444/),
    ).toBeVisible();
    expect(within(rows[2]!).getByText('LIVE')).toBeVisible();
    expect(
      within(rows[2]!).getByRole('button', { name: 'Use Real account' }),
    ).toBeEnabled();
  });

  it('an operator reads the list and is offered no change; a viewer is not asked to load it', async () => {
    const calls = stubFetch({
      ...baseRoutes(),
      'GET /api/ctrader-accounts': ctraderAccounts({ accounts: [saved()] }),
    });
    const view = renderCard(<CtraderAccounts />, 'operator');
    await rowOf('Second demo');
    expect(screen.queryByRole('button', { name: 'Add account' })).toBeNull();
    expect(screen.queryByRole('button', { name: /^Use / })).toBeNull();
    expect(screen.queryByRole('button', { name: /^Remove / })).toBeNull();
    expect(
      screen.getByText('Only an admin can add, change or select an account.'),
    ).toBeVisible();
    view.unmount();

    calls.length = 0;
    renderCard(<CtraderAccounts />, 'viewer');
    expect(
      await screen.findByText(
        'The cTrader accounts are shown to operators and admins.',
      ),
    ).toBeVisible();
    expect(calls.some((c) => c.url === '/api/ctrader-accounts')).toBe(false);
  });

  it('adding an account: the tokens are typed into password fields, sent once, and gone from the page afterwards', async () => {
    const calls = stubFetch({
      ...baseRoutes(),
      'POST /api/ctrader-accounts': saved(),
    });
    setCsrfToken('csrf-test-token');
    renderCard(<CtraderAccounts />, 'admin');
    const user = userEvent.setup();
    await user.click(
      await screen.findByRole('button', { name: 'Add account' }),
    );
    const dialog = await screen.findByRole('dialog');
    const access = within(dialog).getByLabelText('Access token');
    const refresh = within(dialog).getByLabelText('Refresh token');
    expect(access).toHaveAttribute('type', 'password');
    expect(refresh).toHaveAttribute('type', 'password');
    expect(access).toHaveAttribute('autocomplete', 'off');

    // nothing typed yet: said in the dialog, nothing sent
    await user.click(
      within(dialog).getByRole('button', { name: 'Save account' }),
    );
    expect(within(dialog).getByRole('alert')).toHaveTextContent(
      'Enter a label',
    );

    await user.type(within(dialog).getByLabelText('Label'), 'Second demo');
    await user.type(within(dialog).getByLabelText('Account id'), '777');
    await user.type(access, 'made-up-access-token-1234');
    await user.type(refresh, 'made-up-refresh-token-5678');
    await user.click(
      within(dialog).getByRole('button', { name: 'Save account' }),
    );
    await waitFor(() => {
      expect(screen.queryByRole('dialog')).toBeNull();
    });
    const sent = calls.find(
      (c) => c.method === 'POST' && c.url === '/api/ctrader-accounts',
    )!;
    expect(sent.body).toEqual({
      label: 'Second demo',
      mode: 'DEMO',
      accountId: 777,
      accessToken: 'made-up-access-token-1234',
      refreshToken: 'made-up-refresh-token-5678',
    });
    expect(sent.headers.get('X-CSRF-Token')).toBe('csrf-test-token');
    // neither token is anywhere in the page, the toast or the log line
    expect(document.body.innerHTML).not.toContain('made-up-access-token');
    expect(document.body.innerHTML).not.toContain('made-up-refresh-token');
  });

  it('an account without tokens is saved without them: it signs in with the server’s', async () => {
    const calls = stubFetch({
      ...baseRoutes(),
      'POST /api/ctrader-accounts': saved({ tokens: 'server' }),
    });
    renderCard(<CtraderAccounts />, 'admin');
    const user = userEvent.setup();
    await user.click(
      await screen.findByRole('button', { name: 'Add account' }),
    );
    const dialog = await screen.findByRole('dialog');
    await user.type(within(dialog).getByLabelText('Label'), 'Real account');
    await user.click(within(dialog).getByLabelText('Mode'));
    await user.click(
      await screen.findByRole('option', { name: 'LIVE (real money)' }),
    );
    await user.type(within(dialog).getByLabelText('Account id'), '888');
    await user.click(
      within(dialog).getByRole('button', { name: 'Save account' }),
    );
    await waitFor(() => {
      expect(calls.some((c) => c.method === 'POST')).toBe(true);
    });
    expect(calls.find((c) => c.method === 'POST')!.body).toEqual({
      label: 'Real account',
      mode: 'LIVE',
      accountId: 888,
    });
  });

  it('a LIVE account is selected only after the word LIVE is typed, and the word is sent to the server', async () => {
    const calls = stubFetch({
      ...baseRoutes(),
      'GET /api/ctrader-accounts': ctraderAccounts({ accounts: [REAL] }),
      'POST /api/ctrader-accounts/activate': {
        ...ctraderAccounts({ accounts: [REAL], restartRequired: true }),
        changed: true,
        unchecked: [],
      },
    });
    renderCard(<CtraderAccounts />, 'admin');
    const user = userEvent.setup();
    await user.click(
      await screen.findByRole('button', { name: 'Use Real account' }),
    );
    const dialog = await screen.findByRole('dialog');
    expect(dialog).toHaveTextContent('trades real money');
    expect(dialog).toHaveTextContent('The loop stays off until you start it');
    expect(dialog).toHaveTextContent('The risk settings stay as they are');
    const confirm = within(dialog).getByRole('button', {
      name: 'Use this account',
    });
    expect(confirm).toBeDisabled();
    await user.type(within(dialog).getByRole('textbox'), 'live');
    expect(confirm).toBeDisabled();
    await user.clear(within(dialog).getByRole('textbox'));
    await user.type(within(dialog).getByRole('textbox'), 'LIVE');
    expect(confirm).toBeEnabled();
    expect(calls.some((c) => c.method === 'POST')).toBe(false);
    await user.click(confirm);
    await waitFor(() => {
      expect(calls.some((c) => c.method === 'POST')).toBe(true);
    });
    expect(calls.find((c) => c.method === 'POST')!.body).toEqual({
      target: REAL.id,
      confirm: 'LIVE',
    });
  });

  it('a DEMO account needs one confirmation; what the server could not check is shown and has to be accepted', async () => {
    let attempts = 0;
    const calls = stubFetch({
      ...baseRoutes(),
      'GET /api/ctrader-accounts': ctraderAccounts({ accounts: [saved()] }),
      'POST /api/ctrader-accounts/activate': () => {
        attempts += 1;
        return attempts === 1
          ? json(
              {
                statusCode: 409,
                message: 'Not checked: the service is not signed in.',
                unchecked: [
                  'the service is not signed in to the account in use, so its open positions and waiting orders were not read',
                ],
              },
              409,
            )
          : json({
              ...ctraderAccounts({
                accounts: [saved({ selected: true })],
                restartRequired: true,
              }),
              changed: true,
              unchecked: [],
            });
      },
    });
    renderCard(<CtraderAccounts />, 'admin');
    const user = userEvent.setup();
    await user.click(
      await screen.findByRole('button', { name: 'Use Second demo' }),
    );
    const first = await screen.findByRole('dialog');
    // no word to type for a demo account
    expect(within(first).queryByRole('textbox')).toBeNull();
    await user.click(
      within(first).getByRole('button', { name: 'Use this account' }),
    );
    const second = await screen.findByRole('dialog', {
      name: 'Not everything could be checked',
    });
    expect(second).toHaveTextContent(
      'its open positions and waiting orders were not read',
    );
    await user.click(
      within(second).getByRole('button', { name: 'Change the account anyway' }),
    );
    await waitFor(() => {
      expect(attempts).toBe(2);
    });
    const posts = calls.filter((c) => c.method === 'POST');
    expect(posts[0]!.body).toEqual({ target: saved().id });
    expect(posts[1]!.body).toEqual({
      target: saved().id,
      acknowledgeUnchecked: true,
    });
  });

  it('after a change the panel says to restart, and neither the selected account nor the one still running can be removed', async () => {
    stubFetch({
      ...baseRoutes(),
      'GET /api/ctrader-accounts': ctraderAccounts({
        environment: {
          label: 'Server environment',
          mode: 'DEMO',
          accountId: 1234567,
          selected: false,
          running: true,
        },
        accounts: [saved({ selected: true }), REAL],
        selected: saved().id,
        restartRequired: true,
        signIn: {
          source: 'environment',
          label: 'Server environment',
          mode: 'DEMO',
          accountId: 1234567,
          authorized: false,
          held: 'restart the service to sign in with it',
        },
      }),
    });
    renderCard(<CtraderAccounts />, 'admin');
    const alert = await screen.findByRole('alert');
    expect(alert).toHaveTextContent(
      'Restart the service to sign in with Second demo (DEMO)',
    );
    expect(alert).toHaveTextContent('the loop stays off');
    const picked = await rowOf('Second demo');
    expect(within(picked).getByText('selected · after restart')).toBeVisible();
    expect(
      within(picked).getByRole('button', { name: 'Remove Second demo' }),
    ).toBeDisabled();
    const env = await rowOf('Server environment');
    expect(within(env).getByText('signed out · until restart')).toBeVisible();
    expect(
      within(await rowOf('Real account')).getByRole('button', {
        name: 'Remove Real account',
      }),
    ).toBeEnabled();
  });

  it('tokens that can no longer be read: said in the row, and the account cannot be selected until they are entered again', async () => {
    stubFetch({
      ...baseRoutes(),
      'GET /api/ctrader-accounts': ctraderAccounts({
        accounts: [
          saved({
            readable: false,
            accessToken: { set: true, last4: null },
          }),
        ],
      }),
    });
    renderCard(<CtraderAccounts />, 'admin');
    const row = await rowOf('Second demo');
    expect(
      within(row).getByText('cannot be read: enter them again'),
    ).toBeVisible();
    expect(
      within(row).getByRole('button', { name: 'Use Second demo' }),
    ).toBeDisabled();
    expect(
      within(row).getByRole('button', { name: 'Change Second demo' }),
    ).toBeEnabled();
  });

  it('new tokens for a saved account replace the old ones: a PATCH with the two values and nothing else', async () => {
    const calls = stubFetch({
      ...baseRoutes(),
      'GET /api/ctrader-accounts': ctraderAccounts({ accounts: [saved()] }),
      [`PATCH /api/ctrader-accounts/${saved().id}`]: saved(),
    });
    renderCard(<CtraderAccounts />, 'admin');
    const user = userEvent.setup();
    await user.click(
      await screen.findByRole('button', { name: 'Change Second demo' }),
    );
    const dialog = await screen.findByRole('dialog');
    // the mode and the account id of a saved account are not editable
    expect(within(dialog).queryByLabelText('Account id')).toBeNull();
    expect(within(dialog).getByLabelText('New access token')).toHaveValue('');
    await user.click(
      within(dialog).getByRole('button', { name: 'Save changes' }),
    );
    expect(within(dialog).getByRole('alert')).toHaveTextContent(
      'Nothing to change',
    );
    await user.type(
      within(dialog).getByLabelText('New access token'),
      'made-up-access-token-9999',
    );
    await user.type(
      within(dialog).getByLabelText('New refresh token'),
      'made-up-refresh-token-0000',
    );
    await user.click(
      within(dialog).getByRole('button', { name: 'Save changes' }),
    );
    await waitFor(() => {
      expect(calls.some((c) => c.method === 'PATCH')).toBe(true);
    });
    expect(calls.find((c) => c.method === 'PATCH')!.body).toEqual({
      accessToken: 'made-up-access-token-9999',
      refreshToken: 'made-up-refresh-token-0000',
    });
  });
});
