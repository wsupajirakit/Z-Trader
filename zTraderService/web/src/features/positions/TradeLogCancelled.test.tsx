import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it } from 'vitest';
import type {
  CancelledOrder,
  LedgerResponse,
  LedgerTrade,
  TradeWhy,
} from '../../api/types';
import { terminalStore } from '../../shell/terminalStore';
import { baseRoutes } from '../../test/fixtures';
import { json, stubFetch } from '../../test/fetchStub';
import { renderCard } from '../../test/renderWithProviders';
import { TradeLog } from './TradeLog';
import { cancelBrief } from './tradeWhyText';

afterEach(() => {
  terminalStore.reset();
});

const RECORD =
  'out of reach: the price is 1.39 times the stop distance from the entry (limit 1). On the bars of 2018-2024, of 560 swing limit setups that far from their entry 4 filled later, and those lost 2.97R together';

const TRADE: LedgerTrade = {
  positionId: 691427255,
  symbol: 'XAUUSD',
  side: 'SELL',
  lots: 0.02,
  digits: 2,
  entry: 3989.68,
  openedAt: '2026-12-16T01:00:00.000Z',
  status: 'CLOSED',
  closedAt: '2026-12-16T01:40:00.000Z',
  closePrice: 3984.64,
  closeReason: 'TP',
  closedLots: 0.02,
  grossUsd: 10.08,
  commissionUsd: -0.48,
  swapUsd: 0,
  netUsd: 9.6,
};
/** the owner's order of 16 Dec: a swing SELL limit the price left 1.39 stop distances behind */
const FAR: CancelledOrder = {
  orderUuid: 'gold-swing-aaa',
  orderId: 9001,
  symbol: 'EURUSD',
  digits: 5,
  side: 'SELL',
  lots: 0.02,
  orderType: 'LIMIT',
  entry: 1.08397,
  stopLoss: 1.0915,
  takeProfit: 1.0606,
  sentAt: '2026-12-16T02:02:26.000Z',
  cancelledAt: '2026-12-16T08:32:26.000Z',
  mode: 'SWING',
  reason: `a trade review cancelled it (out_of_reach): ${RECORD}`,
  why: {
    playbook: 'swing #1',
    confidence: 6,
    reason: 'pullback to the 4h EMA',
    ai_verdict: 'CONFIRM',
  },
};
const DROPPED: CancelledOrder = {
  ...FAR,
  orderUuid: 'gold-swing-bbb',
  orderId: null,
  symbol: 'GBPUSD',
  side: 'BUY',
  entry: 1.2501,
  stopLoss: null,
  takeProfit: null,
  sentAt: '2026-12-15T10:00:00.000Z',
  cancelledAt: null,
  reason: 'the swing rule no longer proposes this trade',
  why: null,
};
const SUMMARY = { open: 0, closed: 1, wins: 1, net_usd: 9.6, gross_usd: 10.08 };
const WHY: TradeWhy = {
  recorded: true,
  order_uuid: 'gold-swing-aaa',
  mode: 'SWING',
  engine: 'ta',
  order_type: 'LIMIT',
  sent_at: '2026-12-16T02:02:26.000Z',
  decided: {
    playbook: 'swing #1',
    confidence: 6,
    reason: 'pullback to the 4h EMA',
    summary: '4h down, pullback under way',
    invalidation: 'A 4h close above 1.0915',
    entry: 1.08397,
    sl: 1.0915,
    tp: 1.0606,
    rr: 3.1,
  },
  rule: null,
  ai: null,
  session: null,
  sizing: null,
  guards: null,
  market: null,
  settings: {
    risk_profile: 'Port $50 · high risk',
    config_hash: 'a1b2c3',
    app_version: '1.1.0',
    ai_mode: 'assist',
    ai_model: 'gemini',
    ai_strictness: 'normal',
    risk: null,
  },
  archive_file: null,
  reviews: [
    {
      at: '2026-12-16T08:32:26.000Z',
      kind: 'order',
      trigger: 'out_of_reach',
      why: 'the price is 1.39 times the stop distance from the entry, 6 hours after the setup was found',
      mode: 'act',
      price: 1.07351,
      open_r: null,
      best_r: null,
      stop: 1.0915,
      target: 1.0606,
      action: 'CANCEL',
      new_stop: null,
      confidence: null,
      reason: RECORD,
      by: 'record',
      applied: true,
      note: null,
    },
  ],
};

const logRows = () =>
  within(screen.getByRole('table', { name: 'Trade log' }))
    .getAllByRole('row')
    .slice(1);

describe('trade log: waiting orders the bot cancelled before they filled', () => {
  it('the reason of a cancel reads as a sentence; a cancel by a trade review is told apart', () => {
    expect(cancelBrief(FAR.reason)).toEqual({ review: true, text: RECORD });
    expect(
      cancelBrief(
        'a trade review cancelled this setup (the 4h trend has turned up)',
      ),
    ).toEqual({ review: true, text: 'the 4h trend has turned up' });
    expect(cancelBrief('the swing rule no longer proposes this trade')).toEqual(
      { review: false, text: 'The swing rule no longer proposes this trade' },
    );
    expect(
      cancelBrief('it has waited 12 h without filling (limit 12 h)'),
    ).toEqual({
      review: false,
      text: 'It has waited 12 h without filling (limit 12 h)',
    });
    expect(
      cancelBrief('the loop is off, so nobody is watching this order'),
    ).toEqual({
      review: false,
      text: 'The loop is off, so nobody is watching this order',
    });
    for (const nothing of [null, undefined, '', '  '])
      expect(cancelBrief(nothing)).toEqual({
        review: false,
        text: 'The reason was not stored',
      });
  });

  it('asks the server for them, and lists each at the time it was sent with why it was cancelled', async () => {
    const calls = stubFetch({
      ...baseRoutes(),
      'GET /api/dashboard/trades': {
        trades: [TRADE],
        cancelled: [DROPPED, FAR],
        summary: { ...SUMMARY, cancelled: 2 },
        next_before: null,
      } satisfies LedgerResponse,
    });
    renderCard(<TradeLog />, 'viewer');
    await screen.findByText('XAUUSD');
    expect(
      calls.find((c) => c.url.includes('/api/dashboard/trades'))?.url,
    ).toContain('cancelled=1');

    // newest first by the time sent: the order of 02:02, the trade of 01:00, the order of the day before
    const rows = logRows();
    expect(rows).toHaveLength(3);
    expect(
      rows.map((r) => within(r).getAllByRole('cell')[1]?.textContent),
    ).toEqual(['EURUSD', 'XAUUSD', 'GBPUSD']);

    const far = rows[0]!;
    expect(within(far).getByText('Cancelled · Review')).toBeInTheDocument();
    expect(within(far).getByText('SELL')).toBeInTheDocument();
    expect(within(far).getByText('0.02')).toBeInTheDocument();
    // the price it waited at, its stop and target; no close and no result
    expect(within(far).getByText('1.08397')).toBeInTheDocument();
    expect(within(far).getByText('1.09150')).toBeInTheDocument();
    expect(within(far).getByText('1.06060')).toBeInTheDocument();
    expect(within(far).getByText('6h 30m')).toBeInTheDocument();
    expect(within(far).getByText('SWING')).toBeInTheDocument();
    expect(within(far).queryByText(/\$/)).not.toBeInTheDocument();
    // why: how far the price was, from the review
    expect(
      within(far).getByRole('button', {
        name: 'Why the EURUSD SELL order was cancelled',
      }),
    ).toHaveTextContent(
      'Cancelled: out of reach: the price is 1.39 times the stop distance from the entry (limit 1).',
    );

    const dropped = rows[2]!;
    expect(
      within(dropped).getByText('Cancelled · not filled'),
    ).toBeInTheDocument();
    expect(
      within(dropped).getByRole('button', {
        name: 'Why the GBPUSD BUY order was cancelled',
      }),
    ).toHaveTextContent(
      'Cancelled: The swing rule no longer proposes this trade',
    );

    // the trade between them is as before
    expect(within(rows[1]!).getByText('Closed · TP')).toBeInTheDocument();
    expect(within(rows[1]!).getByText('+$9.60')).toBeInTheDocument();

    // the totals: cancelled orders are counted on their own and are in no other figure
    const summary = screen.getByLabelText('Trade log summary');
    expect(
      within(summary).getByText('1 closed · 1 won (100%)'),
    ).toBeInTheDocument();
    expect(
      within(summary).getByText('2 cancelled before filling'),
    ).toBeInTheDocument();
    expect(
      within(
        screen.getByRole('navigation', { name: 'Trade log pages, top' }),
      ).getByText('1–3 of 3'),
    ).toBeInTheDocument();
  });

  it('the reasons of a cancelled order open from its row: the cancel, its trade review and why it was sent', async () => {
    const calls = stubFetch({
      ...baseRoutes(),
      'GET /api/dashboard/trades': {
        trades: [TRADE],
        cancelled: [FAR],
        summary: { ...SUMMARY, cancelled: 1 },
        next_before: null,
      } satisfies LedgerResponse,
      'GET /api/dashboard/orders/gold-swing-aaa/why': WHY,
    });
    renderCard(<TradeLog />, 'viewer');
    await userEvent.click(
      await screen.findByRole('button', {
        name: 'Why the EURUSD SELL order was cancelled',
      }),
    );
    const dialog = await screen.findByRole('dialog', {
      name: 'Why this order was cancelled · EURUSD SELL 0.02',
    });
    await within(dialog).findByText('Why it was sent');
    expect(
      calls.some((c) =>
        c.url.includes('/api/dashboard/orders/gold-swing-aaa/why'),
      ),
    ).toBe(true);
    const went = within(dialog).getByRole('region', { name: 'How it went' });
    expect(within(went).getByText('1.08397 (limit order)')).toBeInTheDocument();
    expect(within(went).getByText('A trade review')).toBeInTheDocument();
    expect(within(went).getByText(RECORD)).toBeInTheDocument();
    expect(
      within(went).getByText(
        'It never filled: no position was opened, nothing was won or lost',
      ),
    ).toBeInTheDocument();
    // the review of the order while it waited, answered by the measured record
    const review = within(dialog).getByRole('region', {
      name: 'Trade review 1 of 1 (while the order waited)',
    });
    expect(
      within(review).getByText('The price left the order out of reach'),
    ).toBeInTheDocument();
    expect(
      within(review).getByText('The answer of the record'),
    ).toBeInTheDocument();
    expect(
      within(review).getByText('Done: the bot cancelled the waiting order'),
    ).toBeInTheDocument();
    // and what was stored when it was sent
    expect(
      within(
        within(dialog).getByRole('region', { name: 'Why it was sent' }),
      ).getByText('swing #1'),
    ).toBeInTheDocument();
    expect(within(dialog).queryByText('Why it was opened')).toBeNull();

    // closed again; a trade's own dialog is the one for trades
    await userEvent.click(
      within(dialog).getByRole('button', { name: 'Close' }),
    );
    await waitFor(() => {
      expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    });
  });

  it('an order whose record of why it was sent is gone still says how it went', async () => {
    stubFetch({
      ...baseRoutes(),
      'GET /api/dashboard/trades': {
        trades: [],
        cancelled: [DROPPED],
        summary: {
          open: 0,
          closed: 0,
          wins: 0,
          net_usd: 0,
          gross_usd: 0,
          cancelled: 1,
        },
        next_before: null,
      } satisfies LedgerResponse,
      'GET /api/dashboard/orders/gold-swing-bbb/why': {
        ...WHY,
        recorded: false,
        reviews: [],
      } satisfies TradeWhy,
    });
    renderCard(<TradeLog />, 'viewer');
    // no cancel time on the record: no waiting time is made up
    const row = (await screen.findByText('GBPUSD')).closest('tr')!;
    expect(within(row).getByText('1.25010')).toBeInTheDocument();
    await userEvent.click(
      within(row).getByRole('button', {
        name: 'Why the GBPUSD BUY order was cancelled',
      }),
    );
    const dialog = await screen.findByRole('dialog');
    const went = await within(dialog).findByRole('region', {
      name: 'How it went',
    });
    expect(
      within(went).getByText('The swing rule no longer proposes this trade'),
    ).toBeInTheDocument();
    expect(
      within(went).getByText('The time was not stored'),
    ).toBeInTheDocument();
    expect(
      within(dialog).getByText(
        /The bot has no record of why this order was sent/,
      ),
    ).toBeInTheDocument();
  });

  it('older pages bring their cancelled orders with them, and no row comes twice', async () => {
    const older: CancelledOrder = {
      ...DROPPED,
      orderUuid: 'gold-swing-ccc',
      symbol: 'USDJPY',
      digits: 3,
      entry: 151.25,
      sentAt: '2026-12-10T10:00:00.000Z',
    };
    const many = (from: number, count: number): LedgerTrade[] =>
      Array.from({ length: count }, (_, i) => ({
        ...TRADE,
        positionId: 1000 + from + i,
        symbol: `T${String(from + i)}`,
        openedAt: new Date(
          Date.UTC(2026, 11, 14, 9, 0) - (from + i) * 60_000,
        ).toISOString(),
      }));
    const calls = stubFetch({
      ...baseRoutes(),
      'GET /api/dashboard/trades': (req: { url: string }) => {
        const before = new URL(req.url, 'http://x').searchParams.get('before');
        return json({
          trades: before ? many(30, 5) : many(1, 29),
          // the server sends the newest order again with the older page: it must not be listed twice
          cancelled: before ? [FAR, older] : [FAR],
          summary: { ...SUMMARY, closed: 34, wins: 34, cancelled: 2 },
          next_before: before ? null : 777,
        } satisfies LedgerResponse);
      },
    });
    renderCard(<TradeLog />, 'viewer');
    await screen.findByText('T1');
    const top = () =>
      within(screen.getByRole('navigation', { name: 'Trade log pages, top' }));
    // 34 trades and 2 cancelled orders
    expect(top().getByText('1–25 of 36')).toBeInTheDocument();
    expect(logRows()).toHaveLength(25);
    expect(screen.getAllByText('EURUSD')).toHaveLength(1);

    await userEvent.click(
      top().getByRole('button', { name: 'Go to next page' }),
    );
    expect(await screen.findByText('USDJPY')).toBeInTheDocument();
    const asked = calls.filter((c) => c.url.includes('before=777'));
    expect(asked).toHaveLength(1);
    expect(asked[0]!.url).toContain('cancelled=1');
    expect(top().getByText('26–36 of 36')).toBeInTheDocument();
    // 5 loaded first, then 5 trades and one more cancelled order; the repeated one is not there again
    expect(logRows()).toHaveLength(11);
    expect(screen.queryByText('EURUSD')).not.toBeInTheDocument();
    expect(within(logRows().at(-1)!).getByText('151.250')).toBeInTheDocument();
  });

  it('a server from before this sends no cancelled orders: the log is as it was', async () => {
    stubFetch({
      ...baseRoutes(),
      'GET /api/dashboard/trades': {
        trades: [TRADE],
        summary: SUMMARY,
        next_before: null,
      } satisfies LedgerResponse,
    });
    renderCard(<TradeLog />, 'viewer');
    await screen.findByText('XAUUSD');
    expect(logRows()).toHaveLength(1);
    expect(screen.queryByText(/cancelled before filling/)).toBeNull();
    expect(
      within(
        screen.getByRole('navigation', { name: 'Trade log pages, top' }),
      ).getByText('1–1 of 1'),
    ).toBeInTheDocument();
  });
});
