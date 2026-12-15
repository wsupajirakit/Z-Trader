import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';
import { baseRoutes, settings } from '../../test/fixtures';
import { json, stubFetch } from '../../test/fetchStub';
import { renderCard } from '../../test/renderWithProviders';
import { DayTrend } from './DayTrend';
import { dayTrendText, formatDayTrend, parseDayTrend } from './dayTrendRule';

const SAVE = 'POST /api/dashboard/settings';
const pressed = (group: HTMLElement, name: string) =>
  within(group).getByRole('button', { name }).getAttribute('aria-pressed');

describe('day trend', () => {
  it('shows the default the bot ships with: gold at 60 days, a pair off, with what the replay said in view', async () => {
    stubFetch({
      ...baseRoutes(),
      'GET /api/dashboard/settings': settings({ day_trend: 'XAUUSD=60' }),
    });
    renderCard(<DayTrend instruments={['XAUUSD', 'EURUSD']} />);
    const gold = await screen.findByRole('group', { name: 'Day trend XAUUSD' });
    expect(pressed(gold, '60 days')).toBe('true');
    expect(pressed(gold, 'Off')).toBe('false');
    expect(
      pressed(screen.getByRole('group', { name: 'Day trend EURUSD' }), 'Off'),
    ).toBe('true');
    expect(
      screen.getByText(
        /With nothing saved the bot uses XAUUSD 60 days, the owner's choice\./,
      ),
    ).toBeInTheDocument();
    expect(
      screen.getByText('+70.9R 2018–2022 · +18.4R 2023–2024 · −3.3R 2025–2026'),
    ).toBeInTheDocument();
    expect(
      screen.getByText(/made 3\.3R less in 2025–2026/),
    ).toBeInTheDocument();
    expect(screen.getByText(/it is not an\s+edge/)).toBeInTheDocument();
  });

  it('Off saved for gold is shown as off, and the default is still named', async () => {
    stubFetch(baseRoutes());
    renderCard(<DayTrend instruments={['XAUUSD']} />);
    const gold = await screen.findByRole('group', { name: 'Day trend XAUUSD' });
    expect(pressed(gold, 'Off')).toBe('true');
    expect(pressed(gold, '60 days')).toBe('false');
    expect(
      screen.getByText(/With nothing saved the bot uses XAUUSD 60 days/),
    ).toBeInTheDocument();
  });

  it('an operator switches one instrument on or off; the others keep what they had', async () => {
    const calls = stubFetch({
      ...baseRoutes(),
      'GET /api/dashboard/settings': settings({ day_trend: 'EURUSD=90' }),
      [SAVE]: () => json(settings({ day_trend: 'XAUUSD=60,EURUSD=90' })),
    });
    renderCard(<DayTrend instruments={['XAUUSD', 'EURUSD']} />);
    const gold = await screen.findByRole('group', { name: 'Day trend XAUUSD' });
    const eur = screen.getByRole('group', { name: 'Day trend EURUSD' });
    expect(pressed(eur, '90 days')).toBe('true');
    await userEvent.click(
      within(gold).getByRole('button', { name: '60 days' }),
    );
    await waitFor(() => {
      expect(calls.find((c) => c.method === 'POST')?.body).toEqual({
        day_trend: 'EURUSD=90,XAUUSD=60',
      });
    });
    await waitFor(() => {
      expect(within(eur).getByRole('button', { name: 'Off' })).toBeEnabled();
    });
    await userEvent.click(within(eur).getByRole('button', { name: 'Off' }));
    await waitFor(() => {
      expect(calls.filter((c) => c.method === 'POST').pop()?.body).toEqual({
        day_trend: 'off',
      });
    });
  });

  it('shows a lookback and an instrument that were set elsewhere; a viewer cannot change them', async () => {
    const calls = stubFetch({
      ...baseRoutes(),
      'GET /api/dashboard/settings': settings({
        day_trend: 'XAUUSD=250,USDJPY=60',
      }),
    });
    renderCard(<DayTrend instruments={['XAUUSD']} />, 'viewer');
    const gold = await screen.findByRole('group', { name: 'Day trend XAUUSD' });
    expect(pressed(gold, '250 days')).toBe('true');
    const jpy = screen.getByRole('group', { name: 'Day trend USDJPY' });
    expect(pressed(jpy, '60 days')).toBe('true');
    for (const b of within(gold).getAllByRole('button'))
      expect(b).toBeDisabled();
    expect(calls.some((c) => c.method === 'POST')).toBe(false);
  });

  it('a server from before the rule has no such setting: nothing is shown', async () => {
    const old = settings();
    delete old.day_trend;
    const calls = stubFetch({
      ...baseRoutes(),
      'GET /api/dashboard/settings': old,
    });
    renderCard(<DayTrend instruments={['XAUUSD']} />);
    await waitFor(() => {
      expect(
        calls.some((c) => c.url.startsWith('/api/dashboard/settings')),
      ).toBe(true);
    });
    expect(
      screen.queryByRole('group', { name: 'Day trend XAUUSD' }),
    ).not.toBeInTheDocument();
  });

  it('reads and writes the setting as the server does', () => {
    expect(parseDayTrend('off')).toEqual({});
    expect(parseDayTrend(undefined)).toEqual({});
    expect(parseDayTrend('XAUUSD=60, eurusd=90')).toEqual({
      XAUUSD: 60,
      EURUSD: 90,
    });
    expect(formatDayTrend({ XAUUSD: 60, EURUSD: 0 })).toBe('XAUUSD=60');
    expect(formatDayTrend({})).toBe('off');
    expect(dayTrendText('XAUUSD=60,EURUSD=90')).toBe(
      'XAUUSD 60 days, EURUSD 90 days',
    );
    expect(dayTrendText('off')).toBeNull();
  });
});
