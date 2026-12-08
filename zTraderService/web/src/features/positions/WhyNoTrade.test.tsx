import { screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';
import { baseRoutes } from '../../test/fixtures';
import { stubFetch } from '../../test/fetchStub';
import { renderCard } from '../../test/renderWithProviders';
import { WhyNoTrade } from './WhyNoTrade';

const day = (over: object = {}) => ({
  day: '2026-12-08',
  rounds: 48,
  eligible: 18,
  orders: 0,
  headline:
    'No order on 2026-12-08 (UTC). intraday: no order in 18 rounds it could trade in.',
  days: ['2026-12-07', '2026-12-08'],
  today: '2026-12-08',
  loop_enabled: true,
  modes: [
    {
      mode: 'intraday',
      rounds: 48,
      eligible: 18,
      orders: 0,
      reasons: [
        {
          kind: 'no_setup',
          label: 'No Nm bar has closed outside the Asian range yet',
          count: 15,
          instruments: { EURUSD: 9, GBPUSD: 6 },
          example:
            'no-trade: No 15m bar has closed outside the Asian range yet',
          last_at: '2026-12-08T10:15:00.000Z',
        },
        {
          kind: 'over_budget',
          label:
            'the stop is too wide for the risk budget, even at the smallest lot',
          count: 3,
          instruments: { XAUUSD: 3 },
          example: 'skipped: SL width 9.20 exceeds the budget $5',
          last_at: '2026-12-08T10:00:00.000Z',
        },
        {
          kind: 'outside_window',
          label: 'outside the trading window of the mode',
          count: 30,
          instruments: { EURUSD: 30 },
          example: 'skipped: outside the intraday window',
          last_at: '2026-12-08T03:00:00.000Z',
        },
      ],
    },
  ],
  ...over,
});

describe('why no trade', () => {
  it('says in one sentence why there was no order, then lists what stopped the rounds', async () => {
    stubFetch({ ...baseRoutes(), 'GET /api/dashboard/why': day() });
    renderCard(<WhyNoTrade />, 'viewer');
    expect(
      await screen.findByText(/No order on 2026-12-08 \(UTC\)/),
    ).toBeInTheDocument();
    expect(screen.getByText('15×')).toBeInTheDocument();
    expect(
      screen.getByText('No Nm bar has closed outside the Asian range yet'),
    ).toBeInTheDocument();
    expect(screen.getByText('EURUSD 9 · GBPUSD 6')).toBeInTheDocument();
    expect(
      screen.getByText(
        'the stop is too wide for the risk budget, even at the smallest lot',
      ),
    ).toBeInTheDocument();
    expect(screen.getByText('2026-12-08 · today')).toBeInTheDocument();
  });

  it('another day is one click away', async () => {
    const calls = stubFetch({
      ...baseRoutes(),
      'GET /api/dashboard/why': day(),
    });
    renderCard(<WhyNoTrade />, 'viewer');
    await userEvent.click(await screen.findByText('2026-12-07'));
    expect(
      calls.some((c) => c.url === '/api/dashboard/why?day=2026-12-07'),
    ).toBe(true);
  });

  it('a day without a round says whether the loop is on', async () => {
    stubFetch({
      ...baseRoutes(),
      'GET /api/dashboard/why': day({
        rounds: 0,
        eligible: 0,
        modes: [],
        loop_enabled: false,
        headline: 'No round ran on 2026-12-08 (UTC): the loop was off.',
      }),
    });
    renderCard(<WhyNoTrade />, 'viewer');
    expect(await screen.findByText(/The loop is off\./)).toBeInTheDocument();
  });
});
