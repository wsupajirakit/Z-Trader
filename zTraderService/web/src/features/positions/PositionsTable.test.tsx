import { fireEvent, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it } from 'vitest';
import type { LedgerResponse, LedgerTrade, Position } from '../../api/types';
import { baseRoutes, status } from '../../test/fixtures';
import { qk } from '../../api/queryKeys';
import { json, stubFetch } from '../../test/fetchStub';
import { renderApp } from '../../test/renderApp';
import { renderCard } from '../../test/renderWithProviders';
import { terminalStore } from '../../shell/terminalStore';
import { PositionsTable } from './PositionsTable';
import { TradeLog } from './TradeLog';

// what is folded and the rows a page are saved preferences: every test starts from the defaults
afterEach(() => {
  terminalStore.reset();
});

const RUNNING: Position = {
  state: 'RUNNING',
  positionId: 692085525,
  symbol: 'EURUSD',
  digits: 5,
  side: 'BUY',
  lots: 1.43,
  entry: 1.11969,
  stopLoss: 1.11805,
  takeProfit: 1.12279,
  openedAt: Date.now() - 12 * 60_000,
};
const WAITING: Position = {
  state: 'WAITING',
  orderType: 'LIMIT',
  positionId: 77,
  symbol: 'XAUUSD',
  digits: 2,
  side: 'BUY',
  lots: 0.1,
  entry: 3900,
  stopLoss: 3890,
  takeProfit: 3930,
  openedAt: Date.now(),
};

const LEDGER: LedgerResponse = {
  trades: [
    {
      positionId: 691427255,
      symbol: 'XAUUSD',
      side: 'SELL',
      lots: 0.02,
      digits: 2,
      entry: 3989.68,
      openedAt: '2026-10-30T09:28:59.437Z',
      status: 'CLOSED',
      closedAt: '2026-10-30T10:11:52.573Z',
      closePrice: 3984.64,
      closeReason: 'TP',
      closedLots: 0.02,
      grossUsd: 10.08,
      commissionUsd: -0.48,
      swapUsd: 0,
      netUsd: 9.6,
    },
  ],
  summary: { open: 1, closed: 1, wins: 1, net_usd: 9.6, gross_usd: 10.08 },
  next_before: null,
};

describe('positions and trade log', () => {
  it('a filled position says RUNNING with its live profit; a pending order says WAITING', async () => {
    stubFetch({
      ...baseRoutes(),
      'GET /api/dashboard/positions': [RUNNING, WAITING],
      'GET /api/dashboard/status': status({
        prices: {
          EURUSD: { bid: 1.12007, ask: 1.12009, age_sec: 0 },
          XAUUSD: { bid: 3910.2, ask: 3910.5, age_sec: 0 },
        },
      }),
    });
    renderApp('/trades', 'viewer');
    // the page table (the context rail shows a compact copy without the Now column)
    const tables = await screen.findAllByRole('table', {
      name: 'Open positions',
    });
    const table = tables.find((t) =>
      within(t).queryByRole('columnheader', { name: /Now/ }),
    )!;
    const rows = within(table).getAllByRole('row');
    const eur = rows.find((r) => within(r).queryByText('EURUSD'))!;
    expect(within(eur).getByText('● Running')).toBeInTheDocument();
    expect(within(eur).getByText('12m')).toBeInTheDocument();
    expect(within(eur).getByText('+$54.34')).toBeInTheDocument();
    expect(within(eur).getByText('+3.8')).toBeInTheDocument();
    const xau = rows.find((r) => within(r).queryByText('XAUUSD'))!;
    expect(within(xau).getByText('◌ Waiting')).toBeInTheDocument();
    expect(within(xau).getByText('105.0 to fill')).toBeInTheDocument();
    const summary = screen.getAllByLabelText('Open P&L')[0]!;
    expect(within(summary).getByText('1 running')).toBeInTheDocument();
    expect(within(summary).getByText('1 waiting')).toBeInTheDocument();
  });

  it('the trade log shows every closed trade with the broker net and why it closed', async () => {
    stubFetch({
      ...baseRoutes(),
      'GET /api/dashboard/trades': LEDGER,
    });
    renderApp('/trades', 'viewer');
    const user = userEvent.setup();
    await user.click(
      await screen.findByRole('tab', { name: 'Trade log (all)' }),
    );
    const table = await screen.findByRole('table', { name: 'Trade log' });
    expect(within(table).getByText('Closed · TP')).toBeInTheDocument();
    expect(within(table).getByText('+$9.60')).toBeInTheDocument();
    const summary = screen.getByLabelText('Trade log summary');
    expect(
      within(summary).getByText('1 closed · 1 won (100%)'),
    ).toBeInTheDocument();
  });

  it.each([
    [
      'the open positions',
      '/api/dashboard/positions',
      qk.dashboard.positionsAll,
      () => [RUNNING],
      <PositionsTable key="p" />,
      'EURUSD',
    ],
    [
      'the trade log',
      '/api/dashboard/trades',
      qk.dashboard.trades('all'),
      () => LEDGER,
      <TradeLog key="t" />,
      'XAUUSD',
    ],
  ] as const)(
    '%s stay on screen when a refresh fails, with a line that says they are old',
    async (_name, path, key, body, ui, symbol) => {
      let down = false;
      stubFetch({
        ...baseRoutes(),
        [`GET ${path}`]: () => {
          if (down) throw new TypeError('Failed to fetch');
          return json(body());
        },
      });
      const { queryClient } = renderCard(ui, 'viewer');
      await screen.findByText(symbol);

      down = true;
      void queryClient.invalidateQueries({ queryKey: key });
      // two retries first, a second and two seconds apart
      expect(
        await screen.findByText(
          /Could not refresh \(Failed to fetch\)/,
          {},
          { timeout: 10_000 },
        ),
      ).toBeInTheDocument();
      expect(screen.getByText(symbol)).toBeInTheDocument();
    },
  );

  /** closed trades, newest first, one a minute apart; `from` = the number of the first */
  const closedTrades = (from: number, count: number): LedgerTrade[] =>
    Array.from({ length: count }, (_, i) => {
      const n = from + i;
      return {
        ...LEDGER.trades[0]!,
        positionId: 1000 + n,
        symbol: `T${String(n)}`,
        openedAt: new Date(
          Date.UTC(2026, 9, 30, 9, 0) - n * 60_000,
        ).toISOString(),
      };
    });
  const logRows = () =>
    within(screen.getByRole('table', { name: 'Trade log' }))
      .getAllByRole('row')
      .slice(1);
  const pager = (where: 'top' | 'bottom') =>
    within(
      screen.getByRole('navigation', { name: `Trade log pages, ${where}` }),
    );

  it('the trade log comes in pages, with a pager above and under it; rows the server has not sent yet are fetched when a page reaches them', async () => {
    const calls = stubFetch({
      ...baseRoutes(),
      'GET /api/dashboard/trades': (req: { url: string }) => {
        const before = new URL(req.url, 'http://x').searchParams.get('before');
        return json({
          trades: before ? closedTrades(31, 15) : closedTrades(1, 30),
          summary: {
            open: 0,
            closed: 45,
            wins: 45,
            net_usd: 432,
            gross_usd: 453.6,
          },
          next_before: before ? null : 123456,
        } satisfies LedgerResponse);
      },
    });
    renderCard(<TradeLog />, 'viewer');
    expect(await screen.findByText('T1')).toBeInTheDocument();
    // 25 a page by default, of the 45 the ledger holds (30 of them sent)
    expect(logRows()).toHaveLength(25);
    expect(pager('top').getByText('1–25 of 45')).toBeInTheDocument();
    expect(pager('bottom').getByText('1–25 of 45')).toBeInTheDocument();
    expect(calls.filter((c) => c.url.includes('before='))).toHaveLength(0);

    await userEvent.click(
      pager('bottom').getByRole('button', { name: 'Go to next page' }),
    );
    // the second page ends at row 45: the 15 after the first 30 are asked for, from the cursor on
    expect(await screen.findByText('T45')).toBeInTheDocument();
    expect(logRows()).toHaveLength(20);
    expect(pager('top').getByText('26–45 of 45')).toBeInTheDocument();
    const older = calls.filter((c) => c.url.includes('before='));
    expect(older).toHaveLength(1);
    expect(older[0]!.url).toContain('before=123456');
    expect(screen.queryByRole('button', { name: /Load older/ })).toBeNull();
  });

  it('older trades that cannot be loaded say so, and are asked for again on request', async () => {
    let down = true;
    stubFetch({
      ...baseRoutes(),
      'GET /api/dashboard/trades': (req: { url: string }) => {
        const before = new URL(req.url, 'http://x').searchParams.get('before');
        if (before && down) return json({ message: 'broker away' }, 503);
        return json({
          trades: before ? closedTrades(31, 5) : closedTrades(1, 30),
          summary: {
            open: 0,
            closed: 35,
            wins: 35,
            net_usd: 336,
            gross_usd: 352.8,
          },
          next_before: before ? null : 99,
        } satisfies LedgerResponse);
      },
    });
    renderCard(<TradeLog />, 'viewer');
    await screen.findByText('T1');
    await userEvent.click(
      pager('top').getByRole('button', { name: 'Go to next page' }),
    );
    const alert = await screen.findByRole('alert');
    expect(alert).toHaveTextContent(/Older trades could not be loaded/);
    // the rows that are here stay; it does not ask over and over
    expect(logRows()).toHaveLength(5);
    down = false;
    await userEvent.click(
      within(alert).getByRole('button', { name: 'Try again' }),
    );
    expect(await screen.findByText('T35')).toBeInTheDocument();
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
    expect(logRows()).toHaveLength(10);
  });

  it('the line of totals of the trade log folds away on its own, and stays folded', async () => {
    stubFetch({ ...baseRoutes(), 'GET /api/dashboard/trades': LEDGER });
    const first = renderCard(<TradeLog />, 'viewer');
    const totals = await screen.findByRole('button', { name: 'Totals' });
    expect(totals).toHaveAttribute('aria-expanded', 'true');
    expect(screen.getByLabelText('Trade log summary')).toBeInTheDocument();
    await userEvent.click(totals);
    expect(totals).toHaveAttribute('aria-expanded', 'false');
    expect(screen.queryByLabelText('Trade log summary')).toBeNull();
    // the table is untouched
    expect(logRows()).toHaveLength(1);
    first.unmount();
    renderCard(<TradeLog />, 'viewer');
    expect(
      await screen.findByRole('button', { name: 'Totals' }),
    ).toHaveAttribute('aria-expanded', 'false');
    expect(screen.queryByLabelText('Trade log summary')).toBeNull();
    await userEvent.click(screen.getByRole('button', { name: 'Totals' }));
    expect(
      within(screen.getByLabelText('Trade log summary')).getByText(
        '1 closed · 1 won (100%)',
      ),
    ).toBeInTheDocument();
  });

  it('a range of opening days goes to the server: the rows, the totals and the pages are of those days', async () => {
    const calls = stubFetch({
      ...baseRoutes(),
      'GET /api/dashboard/trades': (req: { url: string }) => {
        const q = new URL(req.url, 'http://x').searchParams;
        if (!q.get('from') && !q.get('to')) return json(LEDGER);
        return json({
          trades: q.get('to') ? [] : closedTrades(1, 3),
          summary: q.get('to')
            ? { open: 0, closed: 0, wins: 0, net_usd: 0, gross_usd: 0 }
            : { open: 0, closed: 3, wins: 1, net_usd: -4.5, gross_usd: -3 },
          next_before: null,
        } satisfies LedgerResponse);
      },
    });
    renderCard(<TradeLog />, 'viewer');
    await screen.findByText('1 closed · 1 won (100%)');
    fireEvent.change(screen.getByLabelText('Opened from'), {
      target: { value: '2026-10-29' },
    });
    // from the start of that day on the viewer's clock
    expect(
      await screen.findByText('3 closed · 1 won (33%)'),
    ).toBeInTheDocument();
    expect(screen.getByText('-$4.50')).toBeInTheDocument();
    expect(pager('top').getByText('1–3 of 3')).toBeInTheDocument();
    const fromMs = new Date(2026, 9, 29).getTime();
    expect(calls.at(-1)!.url).toContain(`from=${String(fromMs)}`);
    expect(calls.at(-1)!.url).not.toContain('to=');

    // to the end of the last day: the midnight after it
    fireEvent.change(screen.getByLabelText('Opened to'), {
      target: { value: '2026-10-29' },
    });
    expect(
      await screen.findByText('No trade was opened in these days'),
    ).toBeInTheDocument();
    expect(screen.getByText('0 closed · 0 won')).toBeInTheDocument();
    const toMs = new Date(2026, 9, 30).getTime();
    expect(calls.at(-1)!.url).toContain(`to=${String(toMs)}`);
    // the range is still there to change, with nothing in the table
    expect(screen.getByLabelText('Opened from')).toHaveValue('2026-10-29');

    await userEvent.click(
      screen.getByRole('button', { name: 'Clear the Opened days' }),
    );
    expect(
      await screen.findByText('1 closed · 1 won (100%)'),
    ).toBeInTheDocument();
    expect(screen.getByLabelText('Opened from')).toHaveValue('');
  });

  it('the open positions of the page have the pagers and a line of totals that folds; the compact copy has neither', async () => {
    stubFetch({
      ...baseRoutes(),
      'GET /api/dashboard/positions': [RUNNING, WAITING],
    });
    renderApp('/trades', 'viewer');
    await waitFor(() => {
      expect(
        screen.getAllByRole('table', { name: 'Open positions' }),
      ).toHaveLength(2);
    });
    // one table with pagers (the page), one without (the context rail)
    const top = screen.getAllByRole('navigation', {
      name: 'Open positions pages, top',
    });
    expect(top).toHaveLength(1);
    expect(
      screen.getAllByRole('navigation', {
        name: 'Open positions pages, bottom',
      }),
    ).toHaveLength(1);
    expect(within(top[0]!).getByText('1–2 of 2')).toBeInTheDocument();
    expect(screen.getAllByLabelText('Open P&L')).toHaveLength(2);
    await userEvent.click(
      within(top[0]!).getByRole('button', { name: 'Totals' }),
    );
    // the page's line is folded away, the rail's stays
    expect(screen.getAllByLabelText('Open P&L')).toHaveLength(1);
    await userEvent.click(
      within(top[0]!).getByRole('button', { name: 'Totals' }),
    );
    expect(screen.getAllByLabelText('Open P&L')).toHaveLength(2);
  });
});
