import { screen, within } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import type { LedgerTrade, TradeWhy } from '../../api/types';
import { stubFetch } from '../../test/fetchStub';
import { renderCard } from '../../test/renderWithProviders';
import { TradeWhyDialog } from './TradeWhyDialog';
import { whyLine } from './tradeWhyText';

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
