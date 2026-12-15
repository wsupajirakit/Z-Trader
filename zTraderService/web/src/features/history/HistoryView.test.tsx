import { screen, within } from '@testing-library/react';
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
    });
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
