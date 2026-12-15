import { screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';
import type { HistoryResponse, TradeRow } from '../../api/types';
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
