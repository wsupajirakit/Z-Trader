import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';
import { baseRoutes, settings } from '../../test/fixtures';
import { json, stubFetch } from '../../test/fetchStub';
import { renderCard } from '../../test/renderWithProviders';
import { AiSettings } from './AiSettings';

const SAVE = 'POST /api/dashboard/settings';

describe('AI settings: trade review', () => {
  it('shows the setting, what today has used, and what Act means', async () => {
    stubFetch(baseRoutes());
    renderCard(<AiSettings />);
    const group = await screen.findByRole('group', { name: 'Trade review' });
    expect(within(group).getByRole('button', { name: 'Act' })).toHaveAttribute(
      'aria-pressed',
      'true',
    );
    expect(
      within(group).getByRole('button', { name: 'Advise' }),
    ).toHaveAttribute('aria-pressed', 'false');
    expect(screen.getByText('2 / 8 today')).toBeInTheDocument();
    expect(
      screen.getByText(/It can only take risk off: move a stop closer/),
    ).toBeInTheDocument();
    expect(
      screen.getByText(/Unmeasured: its effect on the result is not known/),
    ).toBeInTheDocument();
  });

  it('an operator changes the setting and the reviews a day; each is saved on its own', async () => {
    const calls = stubFetch({
      ...baseRoutes(),
      [SAVE]: () =>
        json(
          settings({
            trade_review: { mode: 'advise', max_per_day: 8, used_today: 2 },
          }),
        ),
    });
    renderCard(<AiSettings />);
    const group = await screen.findByRole('group', { name: 'Trade review' });
    await userEvent.click(
      within(group).getByRole('button', { name: 'Advise' }),
    );
    await waitFor(() => {
      expect(calls.find((c) => c.method === 'POST')?.body).toEqual({
        trade_review: 'advise',
      });
    });

    const perDay = screen.getByLabelText('Reviews / day');
    await userEvent.clear(perDay);
    await userEvent.type(perDay, '3');
    await userEvent.tab();
    await waitFor(() => {
      expect(calls.filter((c) => c.method === 'POST').pop()?.body).toEqual({
        trade_review_max_per_day: 3,
      });
    });
  });

  it('a viewer sees the setting and cannot change it; no cap means no limit of its own', async () => {
    const calls = stubFetch({
      ...baseRoutes(),
      'GET /api/dashboard/settings': settings({
        trade_review: { mode: 'off', max_per_day: 0, used_today: 0 },
      }),
    });
    renderCard(<AiSettings />, 'viewer');
    const group = await screen.findByRole('group', { name: 'Trade review' });
    for (const name of ['Off', 'Advise', 'Act'])
      expect(within(group).getByRole('button', { name })).toBeDisabled();
    expect(screen.getByText('0 / ∞ today')).toBeInTheDocument();
    expect(screen.queryByLabelText('Reviews / day')).not.toBeInTheDocument();
    expect(calls.some((c) => c.method === 'POST')).toBe(false);
  });

  it('a server from before the trade review has no such setting: the section is left out', async () => {
    const old = settings();
    delete old.trade_review;
    stubFetch({ ...baseRoutes(), 'GET /api/dashboard/settings': old });
    renderCard(<AiSettings />);
    expect(await screen.findByText('AI quota')).toBeInTheDocument();
    expect(
      screen.queryByRole('group', { name: 'Trade review' }),
    ).not.toBeInTheDocument();
  });
});
