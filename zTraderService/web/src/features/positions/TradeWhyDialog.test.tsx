import { screen, within } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import type { LedgerTrade, TradeWhy } from '../../api/types';
import { stubFetch } from '../../test/fetchStub';
import { renderCard } from '../../test/renderWithProviders';
import { TradeWhyDialog } from './TradeWhyDialog';
import { reviewHint, whyLine } from './tradeWhyText';

const TRADE: LedgerTrade = {
  positionId: 42,
  symbol: 'EURUSD',
  side: 'SELL',
  lots: 0.07,
  digits: 5,
  entry: 1.08577,
  openedAt: '2026-12-08T08:45:31.000Z',
  status: 'OPEN',
  closedLots: 0,
  grossUsd: 0,
  commissionUsd: 0,
  swapUsd: 0,
  netUsd: 0,
  mode: 'INTRADAY',
};

const WHY: TradeWhy = {
  recorded: true,
  order_uuid: 'gold-intraday-1',
  mode: 'INTRADAY',
  engine: 'ta',
  order_type: 'STOP',
  sent_at: '2026-12-08T08:45:02.000Z',
  decided: {
    playbook: 'intraday #2',
    confidence: 7,
    reason: 'First break of the Asian range, below EMA200(1h)',
    summary: 'H1 down, range 1.0860-1.0875',
    invalidation: 'A close back above 1.0875',
    entry: 1.08577,
    sl: 1.08748,
    tp: 1.08279,
    rr: 1.74,
  },
  rule: {
    order_type: 'SELL_STOP',
    entry: 1.08577,
    sl: 1.08748,
    tp: 1.08279,
    size: 'full',
    confidence: 7,
    playbook: 'intraday #2',
    reason: 'First break of the Asian range',
  },
  session: {
    key: 'new-york-open',
    name: 'New York open',
    range: '03:00–09:00 New York range',
    entries: '09:10–12:00 New York',
  },
  ai: {
    verdict: 'CONFIRM',
    veto_reason: 'none',
    confidence: 5,
    size: 'half',
    reason: 'Break is clean but momentum is thin',
    risk_note: 'US data at 13:30',
    key_levels: '1.0860 / 1.0828',
    news_risk: 'low',
  },
  sizing: {
    risk_usd: 12,
    size: 'full',
    effective_size: 'half',
    sl_distance: 0.00171,
    raw_lots: 0.0351,
    lots: 0.04,
    max_lot: 2,
  },
  guards: {
    open_positions: 0,
    daily_pnl_usd: -3.2,
    ai_mode_this_round: 'assist',
  },
  market: { bid: 1.0858, ask: 1.08586, spread: 0.00006 },
  settings: {
    risk_profile: 'Strategy test · $50',
    config_hash: 'a1b2c3',
    app_version: '1.2.3',
    ai_mode: 'assist',
    ai_model: 'gemini',
    ai_strictness: 'normal',
    risk: { risk_usd_per_trade: 12, min_confidence: 6, max_open_positions: 0 },
  },
  // no archive link here: the link needs the router, which this test does not mount
  archive_file: null,
};

function open(why: TradeWhy) {
  stubFetch({ 'GET /api/dashboard/trades/42/why': why });
  return renderCard(<TradeWhyDialog trade={TRADE} onClose={() => undefined} />);
}

describe('why a trade was opened', () => {
  it('shows the rule, its score against the bar, the AI answer, the sizing, the guards and the settings', async () => {
    open(WHY);
    const dialog = await screen.findByRole('dialog', {
      name: 'Why this trade · EURUSD SELL 0.07',
    });
    const block = (name: string) =>
      within(within(dialog).getByRole('region', { name }));

    // the reasons arrive after the dialog has opened
    await within(dialog).findByRole('region', { name: 'Why it was opened' });
    const reason = block('Why it was opened');
    expect(reason.getByText('intraday #2')).toBeInTheDocument();
    expect(reason.getByText('7 of 8 (the bar was 6)')).toBeInTheDocument();
    expect(
      reason.getByText('The rules (technical analysis)'),
    ).toBeInTheDocument();
    expect(reason.getByText('A close back above 1.0875')).toBeInTheDocument();

    const sent = block('What was sent');
    expect(sent.getByText('1.08748')).toBeInTheDocument();
    expect(
      sent.getByText(
        'New York open: entries 09:10–12:00 New York, breaks the 03:00–09:00 New York range',
      ),
    ).toBeInTheDocument();
    // a running trade: where it stands, and that it is still open
    const went = block('How it went');
    expect(went.getByText('Still open')).toBeInTheDocument();
    expect(went.getByText('1.08577')).toBeInTheDocument();
    expect(sent.getByText('1.74 : 1')).toBeInTheDocument();

    const ai = block("The AI's answer");
    expect(ai.getByText('CONFIRM')).toBeInTheDocument();
    expect(ai.getByText('5 of 10')).toBeInTheDocument();

    const size = block('How the lot was worked out');
    expect(size.getByText('full, sent as half')).toBeInTheDocument();
    expect(size.getByText('0.04 (worked out as 0.0351)')).toBeInTheDocument();

    const guards = block('What the guards read in that round');
    expect(guards.getByText('Result of the day (USD)')).toBeInTheDocument();
    expect(guards.getByText('-3.2')).toBeInTheDocument();

    const settings = block('Settings of that round');
    expect(settings.getByText('Strategy test · $50')).toBeInTheDocument();
    expect(
      settings.getByText('Open trades / instrument (0 = no cap)'),
    ).toBeInTheDocument();
  });

  it('says so when the AI was not asked, and when the bot has no record of the order', async () => {
    const first = open({ ...WHY, ai: null });
    expect(
      await screen.findByText(/The AI was not asked about this trade/),
    ).toBeInTheDocument();
    first.unmount();

    open({ ...WHY, recorded: false });
    expect(
      await screen.findByText(
        /The bot has no record of an order behind this position/,
      ),
    ).toBeInTheDocument();
    expect(screen.queryByText('intraday #2')).not.toBeInTheDocument();
  });

  it('a closed trade says what closed it, where, and with what result', async () => {
    stubFetch({ 'GET /api/dashboard/trades/42/why': WHY });
    renderCard(
      <TradeWhyDialog
        trade={{
          ...TRADE,
          status: 'CLOSED',
          stopLoss: 1.08577,
          takeProfit: 1.08279,
          closedAt: '2026-12-08T10:59:31.000Z',
          closePrice: 1.08279,
          closeReason: 'TP',
          closedLots: 0.07,
          grossUsd: 20.86,
          commissionUsd: -0.42,
          swapUsd: 0,
          netUsd: 20.44,
        }}
        onClose={() => undefined}
      />,
    );
    const dialog = await screen.findByRole('dialog');
    const went = within(
      await within(dialog).findByRole('region', { name: 'How it went' }),
    );
    expect(went.getByText('Its take-profit')).toBeInTheDocument();
    expect(went.getByText('Stop at the close')).toBeInTheDocument();
    // the target and the price it closed at
    expect(went.getAllByText('1.08279')).toHaveLength(2);
    expect(
      went.getByText(/net \(gross .*commission .*swap/),
    ).toBeInTheDocument();
  });

  it('a trade a review closed says which trigger fired, what the AI answered and why, and what was done', async () => {
    const asked = {
      kind: 'position',
      mode: 'act',
      best_r: 0.12,
      stop: 1.08748,
      target: 1.08279,
      new_stop: null,
      note: null,
    };
    stubFetch({
      'GET /api/dashboard/trades/42/why': {
        ...WHY,
        reviews: [
          {
            ...asked,
            at: '2026-12-08T12:10:00.000Z',
            trigger: 'stalled',
            why: '6 hours after the fill the trade has not shown +1R (open result -0.41R, best +0.12R)',
            price: 1.08647,
            open_r: -0.41,
            action: 'HOLD',
            confidence: 6,
            reason: 'The range still holds below the level',
            applied: false,
          },
          {
            ...asked,
            at: '2026-12-08T14:46:30.000Z',
            trigger: 'near_stop',
            why: 'the open result is -0.83R, 0.17R from the first stop, which has not been moved',
            price: 1.08719,
            open_r: -0.83,
            action: 'CLOSE',
            confidence: 7,
            reason: 'The break has failed: price is back inside the range',
            applied: true,
          },
        ],
      } satisfies TradeWhy,
    });
    renderCard(
      <TradeWhyDialog
        trade={{
          ...TRADE,
          status: 'CLOSED',
          closedAt: '2026-12-08T14:46:35.000Z',
          closePrice: 1.08719,
          closeReason: 'REVIEW',
          netUsd: -10.1,
        }}
        onClose={() => undefined}
      />,
    );
    const dialog = await screen.findByRole('dialog');
    const last = within(
      await within(dialog).findByRole('region', {
        name: 'Trade review 2 of 2',
      }),
    );
    expect(last.getByText('Close to its stop')).toBeInTheDocument();
    expect(
      last.getByText(
        'the open result is -0.83R, 0.17R from the first stop, which has not been moved',
      ),
    ).toBeInTheDocument();
    expect(last.getByText('-0.83R (best so far +0.12R)')).toBeInTheDocument();
    expect(
      last.getByText('CLOSE (its confidence 7 of 10)'),
    ).toBeInTheDocument();
    expect(
      last.getByText('The break has failed: price is back inside the range'),
    ).toBeInTheDocument();
    expect(
      last.getByText('Done: the bot closed the position at market'),
    ).toBeInTheDocument();
    // the earlier review that left the trade alone is there too
    const first = within(
      within(dialog).getByRole('region', { name: 'Trade review 1 of 2' }),
    );
    expect(first.getByText('No progress since the fill')).toBeInTheDocument();
    expect(
      first.getByText('HOLD (its confidence 6 of 10)'),
    ).toBeInTheDocument();
    expect(first.getByText('Nothing was changed')).toBeInTheDocument();
  });

  it('an answer that was not carried out says why; an older server without the list says where to look', async () => {
    const review = {
      at: '2026-12-08T14:46:30.000Z',
      kind: 'position',
      trigger: 'gave_back',
      why: 'the trade showed +0.80R and is back at +0.38R: half of its best open profit is gone (stop -1.00R)',
      mode: 'advise',
      price: 1.08512,
      open_r: 0.38,
      best_r: 0.8,
      stop: 1.08748,
      target: 1.08279,
      action: 'TIGHTEN',
      new_stop: 1.0856,
      confidence: 8,
      reason: 'A lower high on the 15m',
      applied: false,
      note: null,
    };
    const first = open({ ...WHY, reviews: [review] });
    const block = within(
      await screen.findByRole('region', { name: 'Trade review 1 of 1' }),
    );
    expect(
      block.getByText('TIGHTEN the stop to 1.08560 (its confidence 8 of 10)'),
    ).toBeInTheDocument();
    expect(
      block.getByText(/trade review was set to "advise"/),
    ).toBeInTheDocument();
    first.unmount();

    const second = open({
      ...WHY,
      reviews: [
        {
          ...review,
          mode: 'act',
          note: 'the stop is at 1.08540 by now, past the proposed one',
        },
      ],
    });
    expect(
      await screen.findByText(
        'Not done: the stop is at 1.08540 by now, past the proposed one',
      ),
    ).toBeInTheDocument();
    second.unmount();

    // a server from before the list existed: the close is named, and the dialog says where the reason is
    stubFetch({ 'GET /api/dashboard/trades/42/why': WHY });
    renderCard(
      <TradeWhyDialog
        trade={{ ...TRADE, status: 'CLOSED', closeReason: 'REVIEW' }}
        onClose={() => undefined}
      />,
    );
    expect(
      await screen.findByText(
        /The record of the review that closed this trade is not stored/,
      ),
    ).toBeInTheDocument();
  });

  it('a review of an order out of reach: the moment by name, the record it was asked with, the AI answer', async () => {
    open({
      ...WHY,
      reviews: [
        {
          at: '2026-12-16T08:02:00.000Z',
          kind: 'order',
          trigger: 'out_of_reach',
          why: 'the price is 1.39 times the stop distance from the entry, 6 hours after the setup was found. On the bars of 2018-2024, of 560 swing limit setups that far from their entry 4 filled later, and those lost 2.97R together',
          mode: 'act',
          price: 1.07352,
          open_r: null,
          best_r: null,
          stop: 1.0915,
          target: 1.0606,
          action: 'CANCEL',
          new_stop: null,
          confidence: 8,
          reason: 'Lower lows on the 4h and RSI 38: nothing turns back',
          applied: true,
          note: null,
        },
      ],
    });
    const block = within(
      await screen.findByRole('region', {
        name: 'Trade review 1 of 1 (while the order waited)',
      }),
    );
    expect(
      block.getByText('The price left the order out of reach'),
    ).toBeInTheDocument();
    expect(block.getByText(/of 560 swing limit setups/)).toBeInTheDocument();
    expect(
      block.getByText('CANCEL (its confidence 8 of 10)'),
    ).toBeInTheDocument();
    expect(
      block.getByText('Lower lows on the 4h and RSI 38: nothing turns back'),
    ).toBeInTheDocument();
    expect(
      block.getByText('Done: the bot cancelled the waiting order'),
    ).toBeInTheDocument();
  });

  it('a review the measured record answered says so, and names no AI', async () => {
    open({
      ...WHY,
      reviews: [
        {
          at: '2026-12-16T08:02:00.000Z',
          kind: 'order',
          trigger: 'out_of_reach',
          why: 'the price is 1.39 times the stop distance from the entry, 6 hours after the setup was found.',
          mode: 'act',
          price: 1.07352,
          open_r: null,
          best_r: null,
          stop: 1.0915,
          target: 1.0606,
          action: 'CANCEL',
          new_stop: null,
          confidence: null,
          reason:
            'out of reach: the price is 1.39 times the stop distance from the entry (limit 1).',
          by: 'record',
          applied: true,
          note: null,
        },
      ],
    });
    const block = within(
      await screen.findByRole('region', {
        name: 'Trade review 1 of 1 (while the order waited)',
      }),
    );
    expect(block.getByText('The answer of the record')).toBeInTheDocument();
    expect(block.getByText('CANCEL')).toBeInTheDocument();
    expect(block.getByText('The measured reason')).toBeInTheDocument();
    expect(block.queryByText("The AI's answer")).not.toBeInTheDocument();
    expect(block.queryByText("The AI's reason")).not.toBeInTheDocument();
  });

  it('the hint of a trade a review closed, for the trade list', () => {
    const brief = {
      confidence: 7,
      playbook: 'intraday #2',
      ai_verdict: 'CONFIRM',
      reason: 'First break',
    };
    expect(
      reviewHint({
        ...brief,
        review: {
          trigger: 'near_stop',
          why: 'the open result is -0.83R',
          action: 'CLOSE',
          confidence: 7,
          reason: 'The break has failed',
        },
      }),
    ).toBe(
      'asked because the open result is -0.83R; AI 7/10: The break has failed',
    );
    expect(reviewHint(brief)).toBeNull();
    expect(reviewHint({ ...brief, review: null })).toBeNull();
    expect(reviewHint(null)).toBeNull();
  });

  it('the one-line reason of the trade list', () => {
    expect(
      whyLine({
        confidence: 7,
        playbook: 'intraday #2',
        ai_verdict: 'CONFIRM',
        reason: 'First break',
      }),
    ).toBe('7/8 · intraday #2 · AI CONFIRM · First break');
    expect(
      whyLine({
        confidence: 7,
        playbook: 'intraday #2',
        ai_verdict: 'CONFIRM',
        reason: 'First break',
        session: 'New York open',
      }),
    ).toBe('7/8 · intraday #2 · New York open · AI CONFIRM · First break');
    expect(
      whyLine({
        confidence: null,
        playbook: null,
        ai_verdict: null,
        reason: 'r',
      }),
    ).toBe('r');
    expect(whyLine(null)).toBeNull();
  });
});
