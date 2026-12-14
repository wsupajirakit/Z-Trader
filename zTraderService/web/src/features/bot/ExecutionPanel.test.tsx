import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';
import { baseRoutes, status } from '../../test/fixtures';
import { stubFetch } from '../../test/fetchStub';
import { renderApp } from '../../test/renderApp';

const header = (name: string) => screen.findByRole('button', { name });

/** three of the sessions the server offers, in the order of the trading day */
const SESSIONS = [
  {
    key: 'asia-open',
    name: 'Asia open',
    range: '12:00–18:00 New York range',
    from: 1090,
    to: 1260,
    fills_per_week: 3.7,
    mean_r: -0.06,
  },
  {
    key: 'london',
    name: 'London open',
    range: 'Asian range',
    from: 150,
    to: 420,
    fills_per_week: 9.2,
    mean_r: -0.008,
  },
  {
    key: 'new-york-open',
    name: 'New York open',
    range: '03:00–09:00 New York range',
    from: 550,
    to: 720,
    fills_per_week: 8.2,
    mean_r: -0.002,
  },
];
const withSessions = (over: Parameters<typeof status>[0] = {}) =>
  status({
    modes: ['intraday'],
    intraday_sessions: ['london'],
    intraday_session_options: SESSIONS,
    ...over,
  });
const posts = (calls: { method: string; url: string }[], url: string) =>
  calls.filter((c) => c.method === 'POST' && c.url === url);

describe('execution panel', () => {
  it('opens on the auto loop; the single round is folded away', async () => {
    stubFetch(baseRoutes());
    renderApp('/bot', 'operator');
    expect(await header('Auto loop')).toHaveAttribute('aria-expanded', 'true');
    expect(await header('Single round')).toHaveAttribute(
      'aria-expanded',
      'false',
    );
    expect(screen.getByRole('button', { name: 'Start' })).toBeInTheDocument();
    expect(
      screen.queryByRole('button', { name: 'Run now' }),
    ).not.toBeInTheDocument();
  });

  it('switching sections asks first; cancel keeps the loop, confirm swaps them', async () => {
    stubFetch(baseRoutes());
    renderApp('/bot', 'operator');
    const user = userEvent.setup();
    await user.click(await header('Single round'));
    let dialog = await screen.findByRole('dialog');
    expect(
      within(dialog).getByText('Switch to single round'),
    ).toBeInTheDocument();
    await user.click(within(dialog).getByRole('button', { name: 'Cancel' }));
    expect(await header('Auto loop')).toHaveAttribute('aria-expanded', 'true');

    await user.click(await header('Single round'));
    dialog = await screen.findByRole('dialog');
    await user.click(within(dialog).getByRole('button', { name: 'Switch' }));
    await waitFor(async () => {
      expect(await header('Single round')).toHaveAttribute(
        'aria-expanded',
        'true',
      );
    });
    expect(await header('Auto loop')).toHaveAttribute('aria-expanded', 'false');
    expect(screen.getByRole('button', { name: 'Run now' })).toBeInTheDocument();
    expect(
      screen.queryByRole('button', { name: 'Start' }),
    ).not.toBeInTheDocument();
  });

  it('folding the open section needs no confirmation', async () => {
    stubFetch(baseRoutes());
    renderApp('/bot', 'operator');
    const user = userEvent.setup();
    await user.click(await header('Auto loop'));
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    expect(await header('Auto loop')).toHaveAttribute('aria-expanded', 'false');
  });

  it('switching away from a running loop stops it first', async () => {
    const calls = stubFetch({
      ...baseRoutes(),
      'GET /api/dashboard/status': status({ enabled: true }),
      'POST /api/dashboard/automate': status({ enabled: false }),
    });
    renderApp('/bot', 'operator');
    const user = userEvent.setup();
    await user.click(await header('Single round'));
    const dialog = await screen.findByRole('dialog');
    expect(
      within(dialog).getByText('Stop the loop and switch to a single round'),
    ).toBeInTheDocument();
    await user.click(
      within(dialog).getByRole('button', { name: 'Stop loop and switch' }),
    );
    await waitFor(() => {
      expect(posts(calls, '/api/dashboard/automate')).toHaveLength(1);
    });
    expect(posts(calls, '/api/dashboard/automate')[0]).toMatchObject({
      body: { enabled: false },
    });
    expect(await header('Single round')).toHaveAttribute(
      'aria-expanded',
      'true',
    );
  });

  it('a second single round asks first and names the previous result', async () => {
    const calls = stubFetch({
      ...baseRoutes(),
      'POST /api/dashboard/run': { decision: null, outcome: 'NO_TRADE' },
    });
    renderApp('/bot', 'operator');
    const user = userEvent.setup();
    await user.click(await header('Single round'));
    await user.click(
      within(await screen.findByRole('dialog')).getByRole('button', {
        name: 'Switch',
      }),
    );
    await user.click(await screen.findByRole('button', { name: 'Run now' }));
    await waitFor(() => {
      expect(posts(calls, '/api/dashboard/run')).toHaveLength(1);
    });
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: 'Run now' }));
    const dialog = await screen.findByRole('dialog');
    expect(within(dialog).getByText('Run another round')).toBeInTheDocument();
    expect(within(dialog).getByText(/NO_TRADE/)).toBeInTheDocument();
    await user.click(within(dialog).getByRole('button', { name: 'Run again' }));
    await waitFor(() => {
      expect(posts(calls, '/api/dashboard/run')).toHaveLength(2);
    });
  });

  it('intraday sessions: London open is ticked, each row shows its hours and what it made alone', async () => {
    stubFetch({
      ...baseRoutes(),
      'GET /api/dashboard/status': withSessions(),
    });
    renderApp('/bot', 'operator');
    const group = await screen.findByRole('group', {
      name: 'Intraday sessions',
    });
    expect(
      within(group).getByRole('checkbox', { name: 'London open' }),
    ).toBeChecked();
    expect(
      within(group).getByRole('checkbox', { name: 'New York open' }),
    ).not.toBeChecked();
    expect(within(group).getByText('02:30–07:00 ET')).toBeInTheDocument();
    expect(
      within(group).getByText(/8\.2 fills\/wk · 0\.00R a trade/),
    ).toBeInTheDocument();
    expect(
      within(group).getByText(/3\.7 fills\/wk · −0\.06R a trade/),
    ).toBeInTheDocument();
  });

  it('the sessions are offered only when intraday is among the modes', async () => {
    stubFetch({
      ...baseRoutes(),
      'GET /api/dashboard/status': withSessions({ modes: ['swing'] }),
    });
    renderApp('/bot', 'operator');
    const user = userEvent.setup();
    await screen.findByRole('checkbox', { name: 'swing' });
    expect(
      screen.queryByRole('group', { name: 'Intraday sessions' }),
    ).not.toBeInTheDocument();
    await user.click(screen.getByRole('checkbox', { name: 'intraday' }));
    expect(
      await screen.findByRole('group', { name: 'Intraday sessions' }),
    ).toBeInTheDocument();
  });

  it('Start sends the sessions picked, in the order of the trading day, and names them first', async () => {
    const calls = stubFetch({
      ...baseRoutes(),
      'GET /api/dashboard/status': withSessions(),
      'POST /api/dashboard/automate': withSessions({ enabled: true }),
    });
    renderApp('/bot', 'operator');
    const user = userEvent.setup();
    await user.click(
      await screen.findByRole('checkbox', { name: 'New York open' }),
    );
    await user.click(screen.getByRole('checkbox', { name: 'Asia open' }));
    await user.click(screen.getByRole('button', { name: 'Start' }));
    const dialog = await screen.findByRole('dialog');
    expect(
      within(dialog).getByText('Asia open, London open, New York open'),
    ).toBeInTheDocument();
    await user.click(
      within(dialog).getByRole('button', { name: 'Start loop' }),
    );
    await waitFor(() => {
      expect(posts(calls, '/api/dashboard/automate')).toHaveLength(1);
    });
    expect(posts(calls, '/api/dashboard/automate')[0]).toMatchObject({
      body: {
        enabled: true,
        modes: ['intraday'],
        sessions: ['asia-open', 'london', 'new-york-open'],
      },
    });
  });

  it('intraday with no session ticked does not start', async () => {
    const calls = stubFetch({
      ...baseRoutes(),
      'GET /api/dashboard/status': withSessions(),
    });
    renderApp('/bot', 'operator');
    const user = userEvent.setup();
    await user.click(
      await screen.findByRole('checkbox', { name: 'London open' }),
    );
    await user.click(screen.getByRole('button', { name: 'Start' }));
    const dialog = await screen.findByRole('dialog');
    expect(
      within(dialog).getByText('No intraday session selected'),
    ).toBeInTheDocument();
    expect(posts(calls, '/api/dashboard/automate')).toHaveLength(0);
  });

  it('while the loop runs the sessions mirror the server and are locked', async () => {
    stubFetch({
      ...baseRoutes(),
      'GET /api/dashboard/status': withSessions({
        enabled: true,
        intraday_sessions: ['london', 'new-york-open'],
      }),
    });
    renderApp('/bot', 'operator');
    const ny = await screen.findByRole('checkbox', { name: 'New York open' });
    expect(ny).toBeChecked();
    expect(ny).toBeDisabled();
    expect(screen.getByRole('checkbox', { name: 'Asia open' })).toBeDisabled();
  });

  it('a server without sessions shows none and Start sends none', async () => {
    const calls = stubFetch({
      ...baseRoutes(),
      'GET /api/dashboard/status': status({ modes: ['intraday'] }),
      'POST /api/dashboard/automate': status({ enabled: true }),
    });
    renderApp('/bot', 'operator');
    const user = userEvent.setup();
    await screen.findByRole('checkbox', { name: 'intraday' });
    expect(
      screen.queryByRole('group', { name: 'Intraday sessions' }),
    ).not.toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Start' }));
    await user.click(
      within(await screen.findByRole('dialog')).getByRole('button', {
        name: 'Start loop',
      }),
    );
    await waitFor(() => {
      expect(posts(calls, '/api/dashboard/automate')).toHaveLength(1);
    });
    expect(posts(calls, '/api/dashboard/automate')[0]).not.toHaveProperty(
      'body.sessions',
    );
  });
});
