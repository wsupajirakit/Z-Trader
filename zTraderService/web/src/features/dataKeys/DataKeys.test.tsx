import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';
import { setCsrfToken } from '../../api/client';
import type { DataKey } from '../../api/types';
import { baseRoutes } from '../../test/fixtures';
import { stubFetch } from '../../test/fetchStub';
import { renderCard } from '../../test/renderWithProviders';
import { DataKeys } from './DataKeys';

const KEY = `zt_data_${'Ab12Cd34'.repeat(5)}xyz`;
const key = (over: Partial<DataKey> = {}): DataKey => ({
  id: '64b0000000000000000000b1',
  label: 'Laptop',
  prefix: 'zt_data_Ab12Cd…',
  createdAt: '2026-12-18T05:00:00.000Z',
  createdBy: 'root',
  expiresAt: '2027-03-18T05:00:00.000Z',
  lastUsedAt: null,
  revokedAt: null,
  state: 'active',
  ...over,
});

describe('Settings, Data access keys', () => {
  it('lists the keys by label and first characters, with when each was last used, and offers Revoke for a working one only', async () => {
    stubFetch({
      ...baseRoutes(),
      'GET /api/data-keys': [
        key({ lastUsedAt: '2026-12-18T06:00:00.000Z' }),
        key({
          id: '64b0000000000000000000b2',
          label: 'Old laptop',
          state: 'revoked',
          revokedAt: '2026-12-10T00:00:00.000Z',
        }),
      ],
    });
    renderCard(<DataKeys />, 'admin');
    const table = await screen.findByRole('table', {
      name: 'Data access keys',
    });
    const rows = within(table).getAllByRole('row').slice(1);
    expect(rows).toHaveLength(2);
    expect(within(rows[0]!).getByText('Laptop')).toBeVisible();
    expect(within(rows[0]!).getByText('zt_data_Ab12Cd…')).toBeVisible();
    expect(within(rows[0]!).getByText('active')).toBeVisible();
    expect(within(rows[0]!).queryByText('never')).toBeNull();
    expect(
      within(rows[0]!).getByRole('button', { name: 'Revoke Laptop' }),
    ).toBeEnabled();
    expect(within(rows[1]!).getByText('revoked')).toBeVisible();
    expect(within(rows[1]!).getByText('never')).toBeVisible();
    expect(within(rows[1]!).queryByRole('button')).toBeNull();
  });

  it('only an admin sees them: an operator is told so and nothing is asked of the server', async () => {
    const calls = stubFetch(baseRoutes());
    renderCard(<DataKeys />, 'operator');
    expect(
      await screen.findByText('Data access keys are managed by an admin.'),
    ).toBeVisible();
    expect(calls.some((c) => c.url === '/api/data-keys')).toBe(false);
    expect(screen.queryByRole('button', { name: 'Create key' })).toBeNull();
  });

  it('a new key is shown once, in its own window, and is in no toast and no log line afterwards', async () => {
    const calls = stubFetch({
      ...baseRoutes(),
      'POST /api/data-keys': { ...key(), key: KEY },
    });
    setCsrfToken('csrf-test-token');
    renderCard(<DataKeys />, 'admin');
    const user = userEvent.setup();
    await user.click(await screen.findByRole('button', { name: 'Create key' }));
    const form = await screen.findByRole('dialog');
    // a label is needed
    await user.click(within(form).getByRole('button', { name: 'Create key' }));
    expect(within(form).getByRole('alert')).toHaveTextContent('Enter a label');
    await user.type(within(form).getByLabelText('Label'), 'Laptop');
    await user.click(within(form).getByRole('button', { name: 'Create key' }));

    const shown = await screen.findByRole('dialog', { name: /Data key/ });
    expect(within(shown).getByLabelText('The data key')).toHaveValue(KEY);
    expect(shown).toHaveTextContent('It is shown this once and is not stored');
    expect(shown).toHaveTextContent('.local/data-key');
    const sent = calls.find((c) => c.method === 'POST')!;
    expect(sent.body).toEqual({ label: 'Laptop', expiresInDays: 90 });
    expect(sent.headers.get('X-CSRF-Token')).toBe('csrf-test-token');

    await user.click(
      within(shown).getByRole('button', { name: 'I have saved it' }),
    );
    await waitFor(() => {
      expect(screen.queryByRole('dialog')).toBeNull();
    });
    // gone from the page: the toast and the log line named the label only
    expect(document.body.innerHTML).not.toContain(KEY);
    expect(document.body.innerHTML).not.toContain(KEY.slice(8, 30));
  });

  it('revoking asks first, then deletes that key', async () => {
    const calls = stubFetch({
      ...baseRoutes(),
      'GET /api/data-keys': [key()],
      [`DELETE /api/data-keys/${key().id}`]: key({ state: 'revoked' }),
    });
    renderCard(<DataKeys />, 'admin');
    const user = userEvent.setup();
    await user.click(
      await screen.findByRole('button', { name: 'Revoke Laptop' }),
    );
    const confirm = await screen.findByRole('dialog');
    expect(confirm).toHaveTextContent('The key stops working at once');
    expect(calls.some((c) => c.method === 'DELETE')).toBe(false);
    await user.click(within(confirm).getByRole('button', { name: 'Revoke' }));
    await waitFor(() => {
      expect(calls.some((c) => c.method === 'DELETE')).toBe(true);
    });
    expect(calls.find((c) => c.method === 'DELETE')!.url).toBe(
      `/api/data-keys/${key().id}`,
    );
  });
});
