import { fireEvent, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it } from 'vitest';
import type {
  LedgerResponse,
  LedgerStatGroup,
  LedgerStats,
  LedgerTrade,
} from '../../api/types';
import { terminalStore } from '../../shell/terminalStore';
import { baseRoutes } from '../../test/fixtures';
import { json, stubFetch } from '../../test/fetchStub';
import { renderCard } from '../../test/renderWithProviders';
import { TradeLog } from './TradeLog';
import { TradeStats } from './TradeStats';
import {
  holdText,
  luckText,
  oneBetText,
  scopeText,
  symbolLabel,
} from './tradeStatsText';

afterEach(() => {
  terminalStore.reset();
});

const GET = 'GET /api/dashboard/trades';

const trade = (
  id: number,
  symbol: string,
  side: 'BUY' | 'SELL',
  netUsd: number,
  day: string,
): LedgerTrade => ({
  positionId: id,
  symbol,
  side,
  lots: 0.1,
  digits: 5,
  entry: 1.1,
  openedAt: `${day}T09:00:00.000Z`,
  status: 'CLOSED',
  closedAt: `${day}T10:00:00.000Z`,
  closeReason: netUsd > 0 ? 'TP' : 'SL',
  closedLots: 0.1,
  grossUsd: netUsd,
  commissionUsd: 0,
  swapUsd: 0,
  netUsd,
  mode: 'INTRADAY',
});

const LOG: LedgerTrade[] = [
  trade(4, 'XAUUSD', 'BUY', 6, '2026-12-10'),
  trade(3, 'XAUUSD', 'SELL', -20, '2026-12-03'),
  trade(2, 'EURUSD', 'SELL', -4, '2026-12-02'),
  trade(1, 'EURUSD', 'BUY', 10, '2026-12-01'),
];

const group = (rows: LedgerTrade[], key: (t: LedgerTrade) => string) => {
  const by = new Map<string, LedgerTrade[]>();
  for (const t of rows) by.set(key(t), [...(by.get(key(t)) ?? []), t]);
  return [...by.entries()].map(([k, r]): LedgerStatGroup => ({
    key: k,
    closed: r.length,
    wins: r.filter((t) => t.netUsd > 0).length,
    losses: r.filter((t) => t.netUsd < 0).length,
    win_rate:
      Math.round((r.filter((t) => t.netUsd > 0).length / r.length) * 1000) / 10,
    net_usd: r.reduce((n, t) => n + t.netUsd, 0),
  }));
};

/** the figures of some closed trades, as the server works them out (the real work is tested in the service) */
function statsOf(rows: LedgerTrade[]): LedgerStats {
  const wins = rows.filter((t) => t.netUsd > 0);
  const losses = rows.filter((t) => t.netUsd < 0);
  const sum = (r: LedgerTrade[]) => r.reduce((n, t) => n + t.netUsd, 0);
  let running = 0;
  return {
    closed: rows.length,
    wins: wins.length,
    losses: losses.length,
    breakeven: rows.length - wins.length - losses.length,
    win_rate: rows.length
      ? Math.round((wins.length / rows.length) * 1000) / 10
      : null,
    net_usd: sum(rows),
    gross_usd: sum(rows),
    commission_usd: 0,
    swap_usd: 0,
    profit_usd: sum(wins),
    loss_usd: sum(losses),
    profit_factor: losses.length
      ? Math.round((sum(wins) / -sum(losses)) * 100) / 100
      : null,
    avg_win_usd: wins.length ? sum(wins) / wins.length : null,
    avg_loss_usd: losses.length ? sum(losses) / losses.length : null,
    payoff:
      wins.length && losses.length
        ? sum(wins) / wins.length / (-sum(losses) / losses.length)
        : null,
    expectancy_usd: rows.length ? sum(rows) / rows.length : null,
    best_usd: rows.length ? Math.max(...rows.map((t) => t.netUsd)) : null,
    worst_usd: rows.length ? Math.min(...rows.map((t) => t.netUsd)) : null,
    avg_hold_min: rows.length ? 60 : null,
    median_hold_min: rows.length ? 60 : null,
    lots: Math.round(rows.length * 0.1 * 100) / 100,
    max_win_streak: wins.length ? 1 : 0,
    max_loss_streak: losses.length ? 1 : 0,
    current_streak: null,
    max_drawdown_usd: 0,
    curve: [...rows]
      .sort((a, b) => a.openedAt.localeCompare(b.openedAt))
      .map((t) => ({
        t: Date.parse(t.closedAt ?? t.openedAt),
        v: (running += t.netUsd),
      })),
    by_symbol: group(rows, (t) => t.symbol),
    by_side: group(rows, (t) => t.side),
    by_mode: group(rows, () => 'intraday'),
    by_reason: group(rows, (t) => t.closeReason ?? 'unknown'),
  };
}

/** a server that narrows the log by the days and the instruments it is asked for, like the real one */
function server() {
  return {
    ...baseRoutes(),
    [GET]: (req: { url: string }) => {
      const q = new URL(req.url, 'http://x').searchParams;
      const symbols = q.get('symbol')?.split(',') ?? [];
      const from = q.get('from') ? Number(q.get('from')) : 0;
      const to = q.get('to') ? Number(q.get('to')) : Infinity;
      const rows = LOG.filter(
        (t) =>
          (!symbols.length || symbols.includes(t.symbol)) &&
          Date.parse(t.openedAt) >= from &&
          Date.parse(t.openedAt) < to,
      );
      return json({
        trades: rows,
        summary: {
          open: 0,
          closed: rows.length,
          wins: rows.filter((t) => t.netUsd > 0).length,
          net_usd: rows.reduce((n, t) => n + t.netUsd, 0),
          gross_usd: rows.reduce((n, t) => n + t.netUsd, 0),
          cancelled: 0,
        },
        stats: statsOf(rows),
        symbols: ['EURUSD', 'XAUUSD'],
        next_before: null,
      } satisfies LedgerResponse);
    },
  };
}

const figure = (name: string) => within(screen.getByRole('group', { name }));
const askedFor = (calls: { url: string }[]) =>
  new URL(calls.at(-1)!.url, 'http://x').searchParams;

describe('trade log: the figures follow the days and the instruments picked', () => {
  it('shows the figures of the whole log, bigger and in detail, with what they are of', async () => {
    stubFetch(server());
    renderCard(<TradeLog />, 'viewer');
    const panel = await screen.findByLabelText('Trade log summary');
    // 10 - 4 - 20 + 6 = -8; two of four won
    expect(figure('Net result').getByText('-$8.00')).toBeInTheDocument();
    expect(figure('Win rate').getByText('50%')).toBeInTheDocument();
    expect(figure('Win rate').getByText('2 won')).toBeInTheDocument();
    expect(figure('Win rate').getByText('2 lost')).toBeInTheDocument();
    expect(figure('Profit factor').getByText('0.67')).toBeInTheDocument();
    expect(figure('Average win').getByText('+$8.00')).toBeInTheDocument();
    expect(figure('Average loss').getByText('-$12.00')).toBeInTheDocument();
    expect(figure('Best trade').getByText('+$10.00')).toBeInTheDocument();
    expect(figure('Worst trade').getByText('-$20.00')).toBeInTheDocument();
    expect(figure('Per trade').getByText('-$2.00')).toBeInTheDocument();
    expect(figure('Held').getByText('1h 00m')).toBeInTheDocument();
    expect(
      within(panel).getByText('All days · every instrument'),
    ).toBeInTheDocument();
    // the splits
    const bySymbol = within(screen.getByRole('group', { name: 'By symbol' }));
    expect(bySymbol.getByText('EURUSD')).toBeInTheDocument();
    expect(bySymbol.getByText('+$6.00')).toBeInTheDocument();
    expect(bySymbol.getByText('-$14.00')).toBeInTheDocument();
    expect(
      within(screen.getByRole('group', { name: 'By side' })).getByText('SELL'),
    ).toBeInTheDocument();
    expect(
      within(screen.getByRole('group', { name: 'By how it closed' })).getByText(
        'Take-profit',
      ),
    ).toBeInTheDocument();
    // the curve says where it started and where it ended
    expect(
      screen.getByRole('img', {
        name: 'Running net result after each closed trade: from $0 to -$8.00, lowest -$14.00, highest +$10.00',
      }),
    ).toBeInTheDocument();
    // the line on top: closed, won and lost
    expect(within(panel).getByLabelText('Closed trades')).toHaveTextContent(
      '4 closed · 2 won · 2 lost (50% won)',
    );
  });

  it('picking an instrument sends it to the server, and the figures and the rows are those of it', async () => {
    const calls = stubFetch(server());
    renderCard(<TradeLog />, 'viewer');
    await screen.findByLabelText('Trade log summary');
    const picks = () => screen.getByRole('group', { name: 'Symbol filter' });
    expect(
      within(picks()).getByRole('button', { name: 'All symbols' }),
    ).toHaveAttribute('aria-pressed', 'true');
    expect(
      within(picks())
        .getAllByRole('button')
        .map((b) => b.textContent),
    ).toEqual(['All symbols', 'EURUSD', 'XAUUSD']);

    await userEvent.click(
      within(picks()).getByRole('button', { name: 'XAUUSD' }),
    );
    // 6 - 20 = -14, one of two won
    expect(
      await figure('Net result').findByText('-$14.00'),
    ).toBeInTheDocument();
    expect(askedFor(calls).get('symbol')).toBe('XAUUSD');
    expect(figure('Win rate').getByText('50%')).toBeInTheDocument();
    expect(figure('Profit factor').getByText('0.30')).toBeInTheDocument();
    expect(screen.getByText('All days · XAUUSD')).toBeInTheDocument();
    expect(screen.getByLabelText('Closed trades')).toHaveTextContent(
      '2 closed · 1 won · 1 lost (50% won)',
    );
    // won and lost each in its own colour, side by side
    expect(
      within(screen.getByLabelText('Closed trades')).getByText('1 lost'),
    ).toBeInTheDocument();
    expect(
      within(screen.getByLabelText('Closed trades')).getByText('1 won'),
    ).toBeInTheDocument();
    expect(
      within(screen.getByRole('group', { name: 'By symbol' })).queryByText(
        'EURUSD',
      ),
    ).not.toBeInTheDocument();
    // the table holds the gold trades only
    const rows = within(
      screen.getByRole('table', { name: 'Trade log' }),
    ).getAllByRole('row');
    expect(rows.filter((r) => within(r).queryByText('EURUSD'))).toHaveLength(0);
    expect(rows.filter((r) => within(r).queryByText('XAUUSD'))).toHaveLength(2);
    expect(
      within(picks()).getByRole('button', { name: 'XAUUSD' }),
    ).toHaveAttribute('aria-pressed', 'true');
    expect(
      within(picks()).getByRole('button', { name: 'All symbols' }),
    ).toHaveAttribute('aria-pressed', 'false');

    // a second instrument is added to the pick; the whole log again
    await userEvent.click(
      within(picks()).getByRole('button', { name: 'EURUSD' }),
    );
    expect(await figure('Net result').findByText('-$8.00')).toBeInTheDocument();
    expect(askedFor(calls).get('symbol')).toBe('EURUSD,XAUUSD');
    expect(screen.getByText('All days · EURUSD, XAUUSD')).toBeInTheDocument();

    // one taken out of the pick, then all symbols
    await userEvent.click(
      within(picks()).getByRole('button', { name: 'XAUUSD' }),
    );
    expect(await figure('Net result').findByText('+$6.00')).toBeInTheDocument();
    expect(askedFor(calls).get('symbol')).toBe('EURUSD');
    await userEvent.click(
      within(picks()).getByRole('button', { name: 'All symbols' }),
    );
    expect(await figure('Net result').findByText('-$8.00')).toBeInTheDocument();
    expect(askedFor(calls).has('symbol')).toBe(false);
  });

  it('the days and the instruments together: the figures are those of both, and say so', async () => {
    const calls = stubFetch(server());
    renderCard(<TradeLog />, 'viewer');
    await screen.findByLabelText('Trade log summary');
    // from 2 Dec on the viewer's clock: the EUR loss, and both gold trades
    fireEvent.change(screen.getByLabelText('Opened from'), {
      target: { value: '2026-12-02' },
    });
    expect(
      await figure('Net result').findByText('-$18.00'),
    ).toBeInTheDocument();
    expect(askedFor(calls).get('from')).toBe(
      String(new Date(2026, 11, 2).getTime()),
    );
    expect(
      screen.getByText('Opened from 2 Dec 2026 · every instrument'),
    ).toBeInTheDocument();
    expect(figure('Win rate').getByText('33.3%')).toBeInTheDocument();

    // and only gold: -20 and +6
    await userEvent.click(
      within(screen.getByRole('group', { name: 'Symbol filter' })).getByRole(
        'button',
        { name: 'XAUUSD' },
      ),
    );
    expect(
      await figure('Net result').findByText('-$14.00'),
    ).toBeInTheDocument();
    const asked = askedFor(calls);
    expect(asked.get('symbol')).toBe('XAUUSD');
    expect(asked.get('from')).toBe(String(new Date(2026, 11, 2).getTime()));
    expect(
      screen.getByText('Opened from 2 Dec 2026 · XAUUSD'),
    ).toBeInTheDocument();

    // up to 5 Dec as well: the gold loss of 3 Dec alone
    fireEvent.change(screen.getByLabelText('Opened to'), {
      target: { value: '2026-12-05' },
    });
    expect(
      await figure('Net result').findByText('-$20.00'),
    ).toBeInTheDocument();
    expect(figure('Win rate').getByText('0%')).toBeInTheDocument();
    expect(figure('Profit factor').getByText('0.00')).toBeInTheDocument();
    expect(
      screen.getByText('Opened 2 Dec 2026 – 5 Dec 2026 · XAUUSD'),
    ).toBeInTheDocument();

    // nothing matches: no figures to speak of, and the table says why
    await userEvent.click(
      within(screen.getByRole('group', { name: 'Symbol filter' })).getByRole(
        'button',
        { name: 'EURUSD' },
      ),
    );
    await userEvent.click(
      within(screen.getByRole('group', { name: 'Symbol filter' })).getByRole(
        'button',
        { name: 'XAUUSD' },
      ),
    );
    expect(await figure('Net result').findByText('-$4.00')).toBeInTheDocument();
    fireEvent.change(screen.getByLabelText('Opened from'), {
      target: { value: '2026-12-20' },
    });
    fireEvent.change(screen.getByLabelText('Opened to'), {
      target: { value: '2026-12-21' },
    });
    expect(
      await screen.findByText('No trade matches these filters'),
    ).toBeInTheDocument();
    expect(figure('Net result').getByText('$0.00')).toBeInTheDocument();
    expect(figure('Win rate').getByText('—')).toBeInTheDocument();
    expect(
      screen.getByText('No closed trade in these days and instruments'),
    ).toBeInTheDocument();
    expect(screen.queryByRole('group', { name: 'By symbol' })).toBeNull();
  });

  it('the figures fold away with the totals and come back', async () => {
    stubFetch(server());
    renderCard(<TradeLog />, 'viewer');
    const totals = await screen.findByRole('button', { name: 'Totals' });
    expect(figure('Net result').getByText('-$8.00')).toBeInTheDocument();
    await userEvent.click(totals);
    expect(screen.queryByLabelText('Trade log summary')).toBeNull();
    expect(screen.queryByRole('group', { name: 'Net result' })).toBeNull();
    // the filters stay where they are, and the table with them
    expect(
      screen.getByRole('group', { name: 'Symbol filter' }),
    ).toBeInTheDocument();
    expect(
      screen.getByRole('table', { name: 'Trade log' }),
    ).toBeInTheDocument();
    await userEvent.click(totals);
    expect(figure('Net result').getByText('-$8.00')).toBeInTheDocument();
  });

  it('a server from before the figures sends none: the old line stays, and there is nothing to pick from', async () => {
    stubFetch({
      ...baseRoutes(),
      [GET]: {
        trades: LOG.slice(0, 1),
        summary: { open: 0, closed: 1, wins: 1, net_usd: 6, gross_usd: 6 },
        next_before: null,
      } satisfies LedgerResponse,
    });
    renderCard(<TradeLog />, 'viewer');
    const panel = await screen.findByLabelText('Trade log summary');
    expect(
      within(panel).getByText('1 closed · 1 won (100%)'),
    ).toBeInTheDocument();
    expect(within(panel).getByText('+$6.00')).toBeInTheDocument();
    expect(screen.queryByRole('group', { name: 'Net result' })).toBeNull();
    expect(screen.queryByRole('group', { name: 'Symbol filter' })).toBeNull();
  });
});

describe('the figures panel', () => {
  const none = (): LedgerResponse['summary'] => ({
    open: 0,
    closed: 0,
    wins: 0,
    net_usd: 0,
    gross_usd: 0,
  });

  it('with no losing trade the profit factor is infinite, not a number', () => {
    const rows = [trade(1, 'EURUSD', 'BUY', 5, '2026-12-01')];
    renderCard(
      <TradeStats
        summary={{ ...none(), closed: 1, wins: 1, net_usd: 5 }}
        stats={statsOf(rows)}
        scope="All days · every instrument"
      />,
    );
    expect(figure('Profit factor').getByText('∞')).toBeInTheDocument();
    expect(figure('Average loss').getByText('—')).toBeInTheDocument();
    expect(figure('Payoff').getByText('—')).toBeInTheDocument();
  });

  it('with no trade at all there is one line, not a wall of dashes, and nothing is NaN', () => {
    renderCard(
      <TradeStats
        summary={none()}
        stats={statsOf([])}
        scope="All days · every instrument"
      />,
    );
    expect(figure('Net result').getByText('$0.00')).toBeInTheDocument();
    expect(figure('Win rate').getByText('—')).toBeInTheDocument();
    expect(
      screen.getByText('No closed trade in these days and instruments'),
    ).toBeInTheDocument();
    for (const name of ['Profit factor', 'Held', 'Now', 'By symbol'])
      expect(screen.queryByRole('group', { name })).toBeNull();
    expect(
      screen.queryByRole('img', { name: /Running net result/ }),
    ).toBeNull();
    expect(document.body.textContent).not.toMatch(/NaN|Infinity|undefined/);
  });

  it('the runs, the dip, the costs and the last result are told', () => {
    const rows = [
      trade(1, 'EURUSD', 'BUY', 5, '2026-12-01'),
      trade(2, 'EURUSD', 'BUY', -3, '2026-12-02'),
    ];
    renderCard(
      <TradeStats
        summary={{ ...none(), closed: 2, wins: 1, net_usd: 2 }}
        stats={{
          ...statsOf(rows),
          max_win_streak: 4,
          max_loss_streak: 3,
          current_streak: { kind: 'loss', n: 2 },
          max_drawdown_usd: 7.5,
          commission_usd: -1.2,
          swap_usd: -0.3,
          avg_hold_min: 3000,
          median_hold_min: 95,
        }}
        scope="All days · every instrument"
      />,
    );
    expect(screen.getByLabelText('Closed trades')).toHaveTextContent(
      '2 closed · 1 won · 1 lost (50% won)',
    );
    expect(figure('Longest wins').getByText('4')).toBeInTheDocument();
    expect(figure('Longest losses').getByText('3')).toBeInTheDocument();
    expect(figure('Now').getByText('2 lost')).toBeInTheDocument();
    expect(figure('Deepest dip').getByText('-$7.50')).toBeInTheDocument();
    expect(figure('Fees').getByText('-$1.50')).toBeInTheDocument();
    expect(
      figure('Fees').getByText('commission -$1.20 · swap -$0.30'),
    ).toBeInTheDocument();
    expect(figure('Held').getByText('2d 2h')).toBeInTheDocument();
    expect(figure('Held').getByText('median 1h 35m')).toBeInTheDocument();
  });

  it('another pick is on its way: the figures on screen are marked as busy', () => {
    renderCard(
      <TradeStats
        summary={none()}
        stats={statsOf([])}
        scope="All days · every instrument"
        refreshing
      />,
    );
    expect(
      figure('Net result').getByText('$0.00').closest('[aria-busy]'),
    ).toHaveAttribute('aria-busy', 'true');
  });
});

describe('more than luck?', () => {
  const summary: LedgerResponse['summary'] = {
    open: 0,
    closed: 10,
    wins: 8,
    net_usd: 110.73,
    gross_usd: 114.6,
  };
  const rows = Array.from({ length: 10 }, (_, i) =>
    trade(i + 1, 'EURUSD', 'SELL', i < 8 ? 14 : -1.5, '2026-12-14'),
  );
  const note = () => screen.getByRole('note', { name: 'More than luck?' });

  it('a profit that luck explains as well says so by day, with how many days it would take, and that it is one bet', () => {
    renderCard(
      <TradeStats
        summary={summary}
        stats={{
          ...statsOf(rows),
          luck: { days: 3, t: 1.73, p: 0.1126, days_needed: 5 },
          one_bet: { side: 'long USD', trades: 10, share: 100 },
        }}
        scope="Opened from 12 Dec 2026 · EURJPY, EURUSD, GBPUSD, USDJPY"
      />,
    );
    expect(note()).toHaveTextContent(
      'Not told apart from luck: 10 trades on 3 days, and trading with no edge shows days this good over 3 days 11% of the time (about 1 time in 9). At this average and spread it would take about 5 trading days to tell.',
    );
    expect(note()).toHaveTextContent(
      'All 10 trades are the same bet: for the dollar. They win and lose together, so they count as far fewer results than their number.',
    );
    expect(note()).toHaveTextContent('(t 1.73)');
    expect(note()).toHaveTextContent(
      'By day, because the trades of one day rise and fall together.',
    );
  });

  it('a result luck rarely gives says that, and that it is one filter among many', () => {
    renderCard(
      <TradeStats
        summary={summary}
        stats={{
          ...statsOf(rows),
          luck: { days: 40, t: 2.95, p: 0.0026, days_needed: 14 },
          one_bet: { side: 'short USD', trades: 5, share: 50 },
        }}
        scope="All days · every instrument"
      />,
    );
    expect(note()).toHaveTextContent(
      'Unlikely to be luck alone: trading with no edge shows days this good over 40 days 0.3% of the time (about 1 time in 385).',
    );
    expect(note()).toHaveTextContent('one filter among many');
    // half on each side of the dollar is no single bet
    expect(note()).not.toHaveTextContent('the same bet');
  });

  it('one day is one result; a loss has nothing to explain; a server without the check says nothing', () => {
    const one = renderCard(
      <TradeStats
        summary={summary}
        stats={{
          ...statsOf(rows),
          luck: { days: 1, t: null, p: null, days_needed: null },
        }}
        scope="All days · every instrument"
      />,
    );
    expect(note()).toHaveTextContent(
      'Too soon to tell: 10 trades on 1 day. One day is one result, however many trades it holds.',
    );
    one.unmount();
    const lost = renderCard(
      <TradeStats
        summary={summary}
        stats={{
          ...statsOf(rows),
          luck: { days: 6, t: -0.8, p: 0.78, days_needed: null },
        }}
        scope="All days · every instrument"
      />,
    );
    expect(note()).toHaveTextContent(
      'The average day of these 6 is not above zero: there is no profit to explain.',
    );
    lost.unmount();
    renderCard(
      <TradeStats
        summary={summary}
        stats={statsOf(rows)}
        scope="All days · every instrument"
      />,
    );
    expect(screen.queryByRole('note', { name: 'More than luck?' })).toBeNull();
  });

  it('the wording of the edges', () => {
    expect(
      luckText({ days: 60, t: 6, p: 0.00002, days_needed: 5 }, 200)?.text,
    ).toContain('less than 0.1% of the time.');
    expect(
      luckText({ days: 4, t: 0.5, p: 0.31, days_needed: 150 }, 13)?.text,
    ).toBe(
      'Not told apart from luck: 13 trades on 4 days, and trading with no edge shows days this good over 4 days 31% of the time (about 1 time in 3). At this average and spread it would take about 150 trading days to tell.',
    );
    // already as many days as it would take: no promise of more
    expect(
      luckText({ days: 12, t: 1.6, p: 0.06, days_needed: 12 }, 30)?.text,
    ).toBe(
      'Not told apart from luck: 30 trades on 12 days, and trading with no edge shows days this good over 12 days 6.0% of the time (about 1 time in 17).',
    );
    // every day the same (no spread to test), or nothing closed
    expect(
      luckText({ days: 3, t: null, p: null, days_needed: null }, 3),
    ).toBeNull();
    expect(
      luckText({ days: 0, t: null, p: null, days_needed: null }, 0),
    ).toBeNull();
    // the one-bet line: from four trades, from 80%
    expect(oneBetText({ side: 'short USD', trades: 8, share: 80 }, 10)).toBe(
      '8 of the 10 trades are the same bet: against the dollar. They win and lose together, so they count as far fewer results than their number.',
    );
    expect(
      oneBetText({ side: 'long USD', trades: 7, share: 70 }, 10),
    ).toBeNull();
    expect(
      oneBetText({ side: 'long USD', trades: 3, share: 100 }, 3),
    ).toBeNull();
    expect(oneBetText(null, 10)).toBeNull();
    expect(oneBetText(undefined, 10)).toBeNull();
  });
});

describe('a symbol the ledger could not name yet', () => {
  it('reads "Unnamed #3", not a bare number: on its button, in its row, in the split and in the scope', async () => {
    const rows = [
      trade(9, '#3', 'BUY', 4, '2026-11-27'),
      trade(1, 'EURUSD', 'BUY', 10, '2026-12-01'),
    ];
    const calls = stubFetch({
      ...baseRoutes(),
      [GET]: (req: { url: string }) => {
        const picked = new URL(req.url, 'http://x').searchParams.get('symbol');
        const shown = picked ? rows.filter((t) => t.symbol === picked) : rows;
        return json({
          trades: shown,
          summary: {
            open: 0,
            closed: shown.length,
            wins: shown.length,
            net_usd: shown.reduce((n, t) => n + t.netUsd, 0),
            gross_usd: 0,
          },
          stats: statsOf(shown),
          symbols: ['#3', 'EURUSD'],
          next_before: null,
        } satisfies LedgerResponse);
      },
    });
    renderCard(<TradeLog />, 'viewer');
    const picks = await screen.findByRole('group', { name: 'Symbol filter' });
    expect(
      within(picks)
        .getAllByRole('button')
        .map((b) => b.textContent),
    ).toEqual(['All symbols', 'Unnamed #3', 'EURUSD']);
    // nothing is picked until it is pressed
    expect(
      within(picks).getByRole('button', { name: 'Unnamed #3' }),
    ).toHaveAttribute('aria-pressed', 'false');
    const table = screen.getByRole('table', { name: 'Trade log' });
    expect(within(table).getByText('Unnamed #3')).toBeInTheDocument();
    expect(within(table).queryByText('#3')).toBeNull();
    expect(
      within(screen.getByRole('group', { name: 'By symbol' })).getByText(
        'Unnamed #3',
      ),
    ).toBeInTheDocument();
    // picked, the server is asked for the id as the ledger holds it
    await userEvent.click(
      within(picks).getByRole('button', { name: 'Unnamed #3' }),
    );
    expect(
      await screen.findByText('All days · Unnamed #3'),
    ).toBeInTheDocument();
    expect(askedFor(calls).get('symbol')).toBe('#3');
  });

  it('a named symbol is shown as it is', () => {
    expect(symbolLabel('EURJPY')).toBe('EURJPY');
    expect(symbolLabel('US500.cash')).toBe('US500.cash');
    expect(symbolLabel('#3')).toBe('Unnamed #3');
    expect(symbolLabel('#x')).toBe('#x');
  });
});

describe('what the figures are of, in words', () => {
  it('names the days and the instruments', () => {
    const none = { from: '', to: '' };
    expect(scopeText(none, [])).toBe('All days · every instrument');
    expect(scopeText(none, ['XAUUSD'])).toBe('All days · XAUUSD');
    expect(
      scopeText({ from: '2026-12-01', to: '' }, ['EURUSD', 'XAUUSD']),
    ).toBe('Opened from 1 Dec 2026 · EURUSD, XAUUSD');
    expect(scopeText({ from: '', to: '2026-12-15' }, [])).toBe(
      'Opened up to 15 Dec 2026 · every instrument',
    );
    expect(scopeText({ from: '2026-12-01', to: '2026-12-15' }, [])).toBe(
      'Opened 1 Dec 2026 – 15 Dec 2026 · every instrument',
    );
    expect(scopeText({ from: '2026-12-09', to: '2026-12-09' }, [])).toBe(
      'Opened 9 Dec 2026 · every instrument',
    );
  });

  it('a hold time reads in minutes, hours or days', () => {
    expect(holdText(null)).toBe('—');
    expect(holdText(0)).toBe('0m');
    expect(holdText(45)).toBe('45m');
    expect(holdText(60)).toBe('1h 00m');
    expect(holdText(185)).toBe('3h 05m');
    expect(holdText(1500)).toBe('1d 1h');
  });
});

describe('the line on top', () => {
  it('says how many were lost, and how many broke even when any did', () => {
    const rows = [
      trade(1, 'EURUSD', 'BUY', 5, '2026-12-01'),
      trade(2, 'EURUSD', 'BUY', -3, '2026-12-02'),
      trade(3, 'EURUSD', 'BUY', 0, '2026-12-03'),
    ];
    renderCard(
      <TradeStats
        summary={{ open: 2, closed: 3, wins: 1, net_usd: 2, gross_usd: 2 }}
        stats={statsOf(rows)}
        scope="All days · every instrument"
      />,
    );
    expect(screen.getByLabelText('Closed trades')).toHaveTextContent(
      '3 closed · 1 won · 1 lost · 1 even (33.3% won)',
    );
    expect(screen.getByText('2 running')).toBeInTheDocument();
  });
});
