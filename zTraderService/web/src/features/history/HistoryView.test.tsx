import { fireEvent, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { HistoryResponse, TradeRow } from '../../api/types';
import { terminalStore } from '../../shell/terminalStore';
import { baseRoutes } from '../../test/fixtures';
import { stubFetch } from '../../test/fetchStub';
import { renderCard } from '../../test/renderWithProviders';
import { HistoryView } from './HistoryView';
import { holdText, sumRows } from './historyRows';

const row = (over: Partial<TradeRow>): TradeRow => ({
  closed_utc: '2026-12-15T04:46:35.000Z',
  position_id: 501,
  instrument: 'XAUUSD',
  side: 'SELL',
  lots: 0.01,
  entry: 3672.75,
  close: 3697.96,
  gross_usd: -25.21,
  net_usd: -25.07,
  strategy: 'GOLD_AI',
  h4_trend: 'UP',
  with_trend: false,
  exit_kind: 'REVIEW',
  hold_min: 778,
  entry_reason: null,
  playbook: 'intraday #2',
  archive_file: null,
  risk_profile: 'Strategy test · $150',
  config_hash: '4b2f86bad0d4',
  ...over,
});

const NONE = { trades: 0, wins: 0, losses: 0, winrate: 0, net_usd: 0 };
const HISTORY: HistoryResponse = {
  days: 30,
  instrument: 'ALL',
  account_mode: 'DEMO',
  summary: NONE,
  with_h4_trend: NONE,
  against_h4_trend: NONE,
  by_strategy: {},
  by_side: { BUY: NONE, SELL: NONE },
  other_symbol_deals: 1,
  trades: [
    row({}),
    row({
      position_id: 502,
      instrument: 'EURUSD',
      side: 'BUY',
      lots: 0.04,
      entry: 1.08542,
      close: 1.08797,
      net_usd: 9.84,
      with_trend: true,
      exit_kind: 'TP',
      hold_min: 134,
      closed_utc: '2026-12-14T16:34:00.000Z',
    }),
    row({
      position_id: 503,
      instrument: 'EURUSD',
      side: 'SELL',
      lots: 0.04,
      entry: 1.0861,
      close: 1.0857,
      net_usd: 1.2,
      with_trend: null,
      exit_kind: 'other',
      hold_min: null,
      closed_utc: '2026-12-12T10:00:00.000Z',
    }),
  ],
};

function open() {
  stubFetch({ ...baseRoutes(), 'GET /api/dashboard/history': HISTORY });
  return renderCard(<HistoryView chart={false} />);
}

/** the Net column of the table, top to bottom */
function nets() {
  const table = screen.getByRole('table', { name: 'Closed trades' });
  return within(table)
    .getAllByRole('row')
    .slice(1)
    .map((r) => within(r).getAllByRole('cell')[6]?.textContent);
}

// what is folded is a saved preference: every test starts unfolded
afterEach(() => {
  terminalStore.reset();
});

describe('trade analytics', () => {
  it('covers every instrument: the sums in total and per instrument, each trade under its own symbol', async () => {
    open();
    expect(
      await screen.findByText('All instruments · last 30 days · DEMO'),
    ).toBeInTheDocument();
    // three trades, two in profit, -14.03 together
    expect(screen.getByText('3 · 67% · -14.03')).toBeInTheDocument();
    const by = within(screen.getByRole('region', { name: 'By instrument' }));
    expect(by.getByText('2 · 100% · +11.04')).toBeInTheDocument();
    expect(by.getByText('1 · 0% · -25.07')).toBeInTheDocument();
    const table = within(screen.getByRole('table', { name: 'Closed trades' }));
    expect(table.getAllByText('EURUSD')).toHaveLength(2);
    expect(table.getByText('XAUUSD')).toBeInTheDocument();
    // what closed it and how long it was held
    expect(table.getByText('REVIEW')).toBeInTheDocument();
    expect(table.getByText('12h 58m')).toBeInTheDocument();
    expect(table.getByText('2h 14m')).toBeInTheDocument();
    expect(
      screen.getByText(/1 closing deal on symbols the bot does not trade/),
    ).toBeInTheDocument();
  });

  it('one instrument can be picked: sums and table are then of that instrument alone', async () => {
    open();
    await userEvent.click(
      await screen.findByRole('button', { name: 'XAUUSD' }),
    );
    expect(
      screen.getByText('XAUUSD · last 30 days · DEMO'),
    ).toBeInTheDocument();
    expect(screen.getAllByText('1 · 0% · -25.07').length).toBeGreaterThan(0);
    const table = within(screen.getByRole('table', { name: 'Closed trades' }));
    expect(table.queryByText('EURUSD')).not.toBeInTheDocument();
    expect(
      screen.queryByRole('region', { name: 'By instrument' }),
    ).not.toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: 'All' }));
    expect(table.getAllByText('EURUSD')).toHaveLength(2);
  });

  it('the summary folds away: its bar keeps the total and the choice of instrument, the table stays', async () => {
    open();
    const bar = await screen.findByRole('button', { name: /^Summary/ });
    expect(bar).toHaveAttribute('aria-expanded', 'true');
    // unfolded, the total is in the sums alone
    expect(screen.getAllByText('3 · 67% · -14.03')).toHaveLength(1);
    await userEvent.click(bar);
    expect(bar).toHaveAttribute('aria-expanded', 'false');
    expect(screen.queryByText('With H4 trend')).not.toBeInTheDocument();
    expect(
      screen.queryByRole('region', { name: 'By instrument' }),
    ).not.toBeInTheDocument();
    expect(within(bar).getByText('3 · 67% · -14.03')).toBeInTheDocument();
    expect(nets()).toHaveLength(3);
    // the instrument can still be picked, for the bar and for the table
    await userEvent.click(screen.getByRole('button', { name: 'XAUUSD' }));
    expect(within(bar).getByText('1 · 0% · -25.07')).toBeInTheDocument();
    expect(nets()).toEqual(['-25.07']);
    await userEvent.click(bar);
    expect(screen.getByText('With H4 trend')).toBeInTheDocument();
    expect(within(bar).queryByText('1 · 0% · -25.07')).not.toBeInTheDocument();
  });

  it('the table folds on its own and comes back in the order it was sorted in', async () => {
    open();
    const bar = await screen.findByRole('button', { name: /^Trades/ });
    expect(within(bar).getByText('3')).toBeInTheDocument();
    const byClose = nets();
    expect(byClose).toEqual(['-25.07', '+9.84', '+1.20']);
    await userEvent.click(
      within(screen.getByRole('table', { name: 'Closed trades' })).getByText(
        'Net',
      ),
    );
    const byNet = nets();
    expect(byNet).not.toEqual(byClose);
    await userEvent.click(bar);
    expect(bar).toHaveAttribute('aria-expanded', 'false');
    expect(
      screen.queryByRole('table', { name: 'Closed trades' }),
    ).not.toBeInTheDocument();
    // the summary is untouched
    expect(screen.getByText('3 · 67% · -14.03')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /^Summary/ })).toHaveAttribute(
      'aria-expanded',
      'true',
    );
    await userEvent.click(bar);
    expect(nets()).toEqual(byNet);
  });

  it('what was folded is still folded when the view is opened again', async () => {
    const first = open();
    await userEvent.click(
      await screen.findByRole('button', { name: /^Summary/ }),
    );
    await userEvent.click(screen.getByRole('button', { name: /^Trades/ }));
    first.unmount();
    open();
    expect(
      await screen.findByRole('button', { name: /^Summary/ }),
    ).toHaveAttribute('aria-expanded', 'false');
    expect(screen.getByRole('button', { name: /^Trades/ })).toHaveAttribute(
      'aria-expanded',
      'false',
    );
    expect(
      JSON.parse(localStorage.getItem('zt:terminal:v1') ?? '{}'),
    ).toMatchObject({ analyticsSummary: false, analyticsTrades: false });
  });

  it('a saved fold is read back when the page loads; anything else saved is unfolded', async () => {
    localStorage.setItem(
      'zt:terminal:v1',
      JSON.stringify({ analyticsTrades: false, analyticsSummary: 'no' }),
    );
    vi.resetModules();
    const fresh = await import('../../shell/terminalStore');
    expect(fresh.terminalStore.get()).toMatchObject({
      analyticsSummary: true,
      analyticsTrades: false,
    });
    // preferences saved before the folds existed
    localStorage.setItem('zt:terminal:v1', JSON.stringify({ chartTf: 'H1' }));
    vi.resetModules();
    const older = await import('../../shell/terminalStore');
    expect(older.terminalStore.get()).toMatchObject({
      chartTf: 'H1',
      analyticsSummary: true,
      analyticsTrades: true,
      tableRows: 25,
      minimized: [],
    });
    // rows a page that are not on offer, and a list of minimized panels that is not a list of names
    localStorage.setItem(
      'zt:terminal:v1',
      JSON.stringify({ tableRows: 7, minimized: ['a.b', 3, null] }),
    );
    vi.resetModules();
    const odd = await import('../../shell/terminalStore');
    expect(odd.terminalStore.get()).toMatchObject({
      tableRows: 25,
      minimized: ['a.b'],
    });
    localStorage.setItem(
      'zt:terminal:v1',
      JSON.stringify({ tableRows: 50, minimized: 'all' }),
    );
    vi.resetModules();
    const kept = await import('../../shell/terminalStore');
    expect(kept.terminalStore.get()).toMatchObject({
      tableRows: 50,
      minimized: [],
    });
  });

  it('a range of closing days narrows everything at once: the sums, the per-instrument lines and the table', async () => {
    open();
    await screen.findByText('All instruments · last 30 days · DEMO');
    // from the 14th on: the gold loss of the 15th and the EURUSD win of the 14th
    fireEvent.change(screen.getByLabelText('Closed (UTC) from'), {
      target: { value: '2026-12-14' },
    });
    expect(
      screen.getByText('All instruments · 2026-12-14 to today · DEMO'),
    ).toBeInTheDocument();
    expect(screen.getByText('2 · 50% · -15.23')).toBeInTheDocument();
    const by = within(screen.getByRole('region', { name: 'By instrument' }));
    expect(by.getByText('1 · 100% · +9.84')).toBeInTheDocument();
    expect(nets()).toEqual(['-25.07', '+9.84']);
    // the 14th alone (both ends count)
    fireEvent.change(screen.getByLabelText('Closed (UTC) to'), {
      target: { value: '2026-12-14' },
    });
    expect(
      screen.getByText('All instruments · 2026-12-14 to 2026-12-14 · DEMO'),
    ).toBeInTheDocument();
    expect(screen.getAllByText('1 · 100% · +9.84').length).toBeGreaterThan(0);
    expect(by.getByText('0 · 0% · +0.00')).toBeInTheDocument();
    expect(nets()).toEqual(['+9.84']);
    // together with one instrument: gold did not close that day
    await userEvent.click(screen.getByRole('button', { name: 'XAUUSD' }));
    expect(
      screen.getByText('No closed trades in this period'),
    ).toBeInTheDocument();
    expect(screen.getAllByText('0 · 0% · +0.00').length).toBeGreaterThan(0);
    await userEvent.click(
      screen.getByRole('button', { name: 'Clear the Closed (UTC) days' }),
    );
    expect(
      screen.getByText('XAUUSD · last 30 days · DEMO'),
    ).toBeInTheDocument();
    expect(nets()).toEqual(['-25.07']);
  });

  it('the table of trades comes in pages, with a pager above and under it; the sums stay those of every trade', async () => {
    const many: HistoryResponse = {
      ...HISTORY,
      trades: Array.from({ length: 12 }, (_, i) =>
        row({
          position_id: 600 + i,
          net_usd: i + 1,
          closed_utc: `2026-12-${String(i + 1).padStart(2, '0')}T10:00:00.000Z`,
        }),
      ),
    };
    stubFetch({ ...baseRoutes(), 'GET /api/dashboard/history': many });
    renderCard(<HistoryView chart={false} />);
    const top = within(
      await screen.findByRole('navigation', {
        name: 'Closed trades pages, top',
      }),
    );
    const bottom = within(
      screen.getByRole('navigation', { name: 'Closed trades pages, bottom' }),
    );
    // 25 a page by default: all twelve
    expect(nets()).toHaveLength(12);
    await userEvent.selectOptions(
      top.getByRole('combobox', { name: 'Rows a page' }),
      '10',
    );
    expect(nets()).toHaveLength(10);
    expect(bottom.getByText('1–10 of 12')).toBeInTheDocument();
    // newest first
    expect(nets()[0]).toBe('+12.00');
    await userEvent.click(
      bottom.getByRole('button', { name: 'Go to next page' }),
    );
    expect(nets()).toEqual(['+2.00', '+1.00']);
    expect(top.getByText('11–12 of 12')).toBeInTheDocument();
    // the summary counts all twelve, whatever page is shown
    expect(screen.getAllByText('12 · 100% · +78.00').length).toBeGreaterThan(0);
    // the choice is one for every paged table, and remembered
    expect(terminalStore.get().tableRows).toBe(10);
  });

  it('the Exit column names a stop that was moved and a close by hand, and says what each means', async () => {
    stubFetch({
      ...baseRoutes(),
      'GET /api/dashboard/history': {
        ...HISTORY,
        trades: [
          row({ position_id: 601, exit_kind: 'LOCK', net_usd: 0.27 }),
          row({ position_id: 602, exit_kind: 'TRAIL', net_usd: 15.22 }),
          row({ position_id: 603, exit_kind: 'TIGHTENED', net_usd: 4.42 }),
          row({ position_id: 604, exit_kind: 'MOVED', net_usd: -3.1 }),
          row({ position_id: 605, exit_kind: 'MANUAL', net_usd: 9.36 }),
          row({ position_id: 606, exit_kind: 'other', net_usd: 1.2 }),
        ],
      },
    });
    renderCard(<HistoryView chart={false} />);
    const table = within(
      await screen.findByRole('table', { name: 'Closed trades' }),
    );
    for (const label of ['LOCK', 'TRAIL', 'REVIEW SL', 'MOVED SL', 'MANUAL'])
      expect(table.getByText(label)).toBeInTheDocument();
    const user = userEvent.setup();
    await user.hover(table.getByText('LOCK'));
    expect(
      await screen.findByRole('tooltip', {
        name: /reached \+1R, the stop went to entry \+0\.1R/,
      }),
    ).toBeInTheDocument();
    await user.unhover(table.getByText('LOCK'));
    // "other" is what is left when nothing on record says what closed it, and says so
    await user.hover(table.getByText('other'));
    expect(
      await screen.findByRole('tooltip', {
        name: /what closed it is not known/,
      }),
    ).toBeInTheDocument();
  });

  it('the sums and the holding time in words', () => {
    expect(sumRows(HISTORY.trades)).toEqual({
      trades: 3,
      wins: 2,
      losses: 1,
      winrate: 67,
      net_usd: -14.03,
    });
    expect(sumRows([])).toEqual(NONE);
    expect(holdText(null)).toBe('—');
    expect(holdText(58)).toBe('58m');
    expect(holdText(778)).toBe('12h 58m');
    expect(holdText(4560)).toBe('3d 4h');
  });
});
