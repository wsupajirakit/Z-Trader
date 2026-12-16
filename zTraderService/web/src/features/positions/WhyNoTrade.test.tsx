import { screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { qk } from '../../api/queryKeys';
import { baseRoutes } from '../../test/fixtures';
import { json, stubFetch, type Recorded } from '../../test/fetchStub';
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

const YESTERDAY = '/api/dashboard/why?day=2026-12-07';
const yesterday = day({
  day: '2026-12-07',
  orders: 1,
  headline: 'One order on 2026-12-07 (UTC).',
});

/** today's answer for every request but the ones named by their URL */
const byDay =
  (others: Record<string, () => Response | Promise<Response>>) =>
  (req: Recorded) =>
    others[req.url]?.() ?? json(day());

// a desktop with a mouse, as the picker asks the browser: the calendar opens next to the field
const media = window.matchMedia.bind(window);
beforeEach(() => {
  window.matchMedia = (query: string): MediaQueryList =>
    Object.assign(media(query), { matches: query.includes('pointer: fine') });
});
afterEach(() => {
  window.matchMedia = media;
});

const button = (name: string | RegExp) => screen.getByRole('button', { name });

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
    // the day shown is today's, in a date field
    expect(screen.getByRole('group', { name: 'Day (UTC)' })).toBeVisible();
    expect(screen.getByDisplayValue('08 Dec 2026')).toBeInTheDocument();
    expect(button('Today')).toHaveAttribute('aria-pressed', 'true');
  });

  it('the calendar offers the days that have a record and no other', async () => {
    stubFetch({
      ...baseRoutes(),
      'GET /api/dashboard/why': byDay({ [YESTERDAY]: () => json(yesterday) }),
    });
    renderCard(<WhyNoTrade />, 'viewer');
    await screen.findByText(/No order on 2026-12-08 \(UTC\)/);
    // today is the last day there is: no day after it
    expect(button('The day after')).toBeDisabled();
    expect(button('The day before')).toBeEnabled();

    await userEvent.click(button(/choose date/i));
    const cell = (d: string) => screen.getByRole('gridcell', { name: d });
    expect(await screen.findByRole('grid')).toBeVisible();
    expect(cell('8')).toHaveAttribute('aria-selected', 'true');
    expect(cell('7')).toBeEnabled();
    expect(cell('6')).toBeDisabled(); // before the first record
    expect(cell('9')).toBeDisabled(); // after today
    await userEvent.click(cell('7'));
    expect(
      await screen.findByText(/One order on 2026-12-07 \(UTC\)/),
    ).toBeInTheDocument();
    expect(screen.getByDisplayValue('07 Dec 2026')).toBeInTheDocument();
    expect(button('Today')).toHaveAttribute('aria-pressed', 'false');
    // the first day there is: no day before it
    expect(button('The day before')).toBeDisabled();
    await userEvent.click(button('The day after'));
    expect(
      await screen.findByText(/No order on 2026-12-08 \(UTC\)/),
    ).toBeInTheDocument();
  });

  it('a day that is over is read ahead once: choosing it shows it with no new request', async () => {
    const calls = stubFetch({
      ...baseRoutes(),
      'GET /api/dashboard/why': byDay({ [YESTERDAY]: () => json(yesterday) }),
    });
    renderCard(<WhyNoTrade />, 'viewer');
    await screen.findByText(/No order on 2026-12-08 \(UTC\)/);
    const asked = () => calls.filter((c) => c.url === YESTERDAY).length;
    await waitFor(() => {
      expect(asked()).toBe(1);
    });

    await userEvent.click(button('The day before'));
    expect(
      await screen.findByText(/One order on 2026-12-07 \(UTC\)/),
    ).toBeInTheDocument();
    expect(screen.getByDisplayValue('07 Dec 2026')).toBeInTheDocument();
    // back to today and to the day again: still the one request
    await userEvent.click(button('Today'));
    expect(screen.getByDisplayValue('08 Dec 2026')).toBeInTheDocument();
    await userEvent.click(button('The day before'));
    expect(asked()).toBe(1);
  });

  it('the picker stays on screen while a day loads: another day can be chosen', async () => {
    stubFetch({
      ...baseRoutes(),
      // this day never answers
      'GET /api/dashboard/why': byDay({
        [YESTERDAY]: () => new Promise<Response>(() => undefined),
      }),
    });
    renderCard(<WhyNoTrade />, 'viewer');
    await userEvent.click(
      await screen.findByRole('button', { name: 'The day before' }),
    );
    expect(await screen.findByText('Loading 2026-12-07…')).toBeInTheDocument();
    expect(
      screen.queryByText(/No order on 2026-12-08 \(UTC\)/),
    ).not.toBeInTheDocument();

    await userEvent.click(button('Today'));
    expect(
      screen.getByText(/No order on 2026-12-08 \(UTC\)/),
    ).toBeInTheDocument();
  });

  it('a day that cannot be loaded says so under the picker, which stays', async () => {
    stubFetch({
      ...baseRoutes(),
      'GET /api/dashboard/why': byDay({
        [YESTERDAY]: () =>
          json({ statusCode: 400, message: 'no such day' }, 400),
      }),
    });
    renderCard(<WhyNoTrade />, 'viewer');
    await userEvent.click(
      await screen.findByRole('button', { name: 'The day before' }),
    );
    expect(await screen.findByText('no such day')).toBeInTheDocument();
    expect(screen.getByDisplayValue('07 Dec 2026')).toBeInTheDocument();
    expect(button('Today')).toBeEnabled();
  });

  it('a refresh that fails keeps the answer on screen and says from when', async () => {
    let down = false;
    stubFetch({
      ...baseRoutes(),
      'GET /api/dashboard/why': () => {
        if (down) throw new TypeError('Failed to fetch');
        return json(day());
      },
    });
    const { queryClient } = renderCard(<WhyNoTrade />, 'viewer');
    await screen.findByText(/No order on 2026-12-08 \(UTC\)/);

    down = true;
    void queryClient.invalidateQueries({
      queryKey: qk.dashboard.why(undefined),
    });
    // two retries first, a second and two seconds apart
    expect(
      await screen.findByText(
        /Could not refresh \(Failed to fetch\)/,
        {},
        { timeout: 10_000 },
      ),
    ).toBeInTheDocument();
    expect(
      screen.getByText(/No order on 2026-12-08 \(UTC\)/),
    ).toBeInTheDocument();
    expect(screen.getByText('15×')).toBeInTheDocument();

    down = false;
    await userEvent.click(screen.getByRole('button', { name: 'Retry' }));
    await waitFor(() => {
      expect(screen.queryByText(/Could not refresh/)).not.toBeInTheDocument();
    });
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
