import { screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { stubFetch } from '../../test/fetchStub';
import { renderCard } from '../../test/renderWithProviders';
import {
  TRADE_WINDOWS_AT,
  TRADE_WINDOWS_OUTSIDE_AT,
  tradeWindows,
  tradeWindowsOutside,
} from '../../test/tradeWindowsFixture';
import { TradeWindowChip } from './TradeWindowChip';

const at = (iso: string) => {
  vi.useFakeTimers({ toFake: ['Date'], now: new Date(iso) });
};

describe('trade-window chip', () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  it('inside the window: chip and dialog say the same, every symbol and mode listed', async () => {
    at(TRADE_WINDOWS_AT);
    stubFetch({ 'GET /api/dashboard/trade-windows': tradeWindows() });
    renderCard(<TradeWindowChip />, 'viewer');
    const chip = await screen.findByTestId('trade-window-chip');
    expect(chip).toHaveTextContent('In trade window · until 19:00');
    for (const k of ['XAUUSD', 'EURUSD', 'GBPUSD', 'USDJPY'])
      expect(screen.getByTestId(`trade-window-dot-${k}`)).toHaveAttribute(
        'data-state',
        'ok',
      );

    await userEvent.click(chip);
    const dialog = await screen.findByRole('dialog', { name: /Trade windows/ });
    const d = within(dialog);
    expect(d.getByTestId('trade-windows-banner')).toHaveTextContent(
      'In trade window · until 19:00',
    );
    // overview: all four symbols, all four modes
    const overview = d.getByTestId('trade-windows-overview');
    expect(within(overview).getAllByRole('row')).toHaveLength(5);
    expect(within(overview).getByText('Swing (no window)')).toBeInTheDocument();
    // every card shows every mode; gold's swing/position are "not allowed"
    const gold = d.getByTestId('trade-windows-XAUUSD');
    expect(
      within(gold).getByRole('img', { name: 'Scalp next 24 hours' }),
    ).toBeInTheDocument();
    expect(within(gold).getAllByText('not allowed')).toHaveLength(3); // scalp, swing, position
    const eur = d.getByTestId('trade-windows-EURUSD');
    expect(
      within(eur).getByText(/In window · until 19:00 \(4 h 00 min\)/),
    ).toBeInTheDocument();

    await userEvent.click(d.getByRole('button', { name: 'Close' }));
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
  });

  it('09:16 BKK, swing open: chip says OUT of window, same as the dialog; schedule in Bangkok time', async () => {
    at(TRADE_WINDOWS_OUTSIDE_AT);
    stubFetch({ 'GET /api/dashboard/trade-windows': tradeWindowsOutside() });
    renderCard(<TradeWindowChip />, 'viewer');
    const chip = await screen.findByTestId('trade-window-chip');
    expect(chip).toHaveTextContent(
      'Out of trade window · opens 14:00 (in 4 h 44 min)',
    );
    expect(chip).toHaveTextContent('loop off');
    expect(chip).not.toHaveTextContent(/in trade window/i);

    await userEvent.click(chip);
    const dialog = await screen.findByRole('dialog', { name: /Trade windows/ });
    const d = within(dialog);
    expect(d.getByTestId('trade-windows-banner')).toHaveTextContent(
      'Out of trade window · opens 14:00 (in 4 h 44 min)',
    );
    const bkk = d.getByTestId('trade-schedule-bkk');
    expect(
      within(bkk).getByText('Trade schedule — Bangkok time'),
    ).toBeInTheDocument();
    expect(within(bkk).getAllByText('Mon 05:05 → Sat 04:55')).toHaveLength(3); // FX
    expect(within(bkk).getByText('Mon 06:00 → Sat 05:00')).toBeInTheDocument(); // gold
    expect(within(bkk).getAllByText('14:30–19:00')).toHaveLength(4); // intraday
    expect(within(bkk).getAllByText('14:00–17:00')).toHaveLength(3); // scalp (not gold)
    expect(within(bkk).getAllByText('20:00–21:00')).toHaveLength(4); // US data
    expect(within(bkk).getByText('14:00–14:30')).toBeInTheDocument(); // GBP UK data
    expect(within(bkk).getAllByText('Daily 05:10')).toHaveLength(3); // position 22:10 UTC
  });

  it('the schedule names every intraday session picked for the loop, with the hours each one trades', async () => {
    at(TRADE_WINDOWS_AT);
    const data = tradeWindows();
    const eur = data.instruments.find((i) => i.key === 'EURUSD');
    if (!eur) throw new Error('fixture: no EURUSD');
    eur.session.intraday_sessions = [
      { key: 'london', name: 'London open', from: 150, to: 420 },
      { key: 'new-york-open', name: 'New York open', from: 550, to: 720 },
    ];
    stubFetch({ 'GET /api/dashboard/trade-windows': data });
    renderCard(<TradeWindowChip />, 'viewer');
    await userEvent.click(await screen.findByTestId('trade-window-chip'));
    const d = within(
      await screen.findByRole('dialog', { name: /Trade windows/ }),
    );
    expect(
      d.getByRole('columnheader', { name: 'Intraday sessions' }),
    ).toBeInTheDocument();
    // New York in winter is 12 hours behind Bangkok: 09:10–12:00 ET = 21:10–00:00
    expect(d.getByText('21:10–00:00 New York open')).toBeInTheDocument();
    expect(d.getByText('14:30–19:00 London open')).toBeInTheDocument();
    expect(d.getByText('09:10–12:00 ET')).toBeInTheDocument();
  });

  it('renders nothing until the server answers', () => {
    stubFetch({});
    renderCard(<TradeWindowChip />, 'viewer');
    expect(screen.queryByTestId('trade-window-chip')).not.toBeInTheDocument();
  });
});
