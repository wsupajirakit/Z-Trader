import { screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { saveFile } from '../../lib/saveFile';
import { baseRoutes } from '../../test/fixtures';
import { json, stubFetch } from '../../test/fetchStub';
import { renderCard } from '../../test/renderWithProviders';
import { TradeExport } from './TradeExport';
import { exportName } from './tradeExportName';
import { TradeLog } from './TradeLog';

// the browser's own "save" is not part of the page: what is handed to it is what is checked
vi.mock('../../lib/saveFile', () => ({ saveFile: vi.fn() }));
const saved = vi.mocked(saveFile);

const EXPORT = 'GET /api/dashboard/trades/export';
const file = (
  body: string,
  type: string,
  name: string,
  rows: number,
  truncated = false,
) =>
  new Response(body, {
    status: 200,
    headers: {
      'content-type': type,
      'content-disposition': `attachment; filename="${name}"`,
      'x-export-rows': String(rows),
      'x-export-truncated': truncated ? 'true' : 'false',
    },
  });

beforeEach(() => {
  saved.mockClear();
});

async function pick(item: RegExp) {
  const user = userEvent.setup();
  await user.click(screen.getByRole('button', { name: 'Export' }));
  await user.click(await screen.findByRole('menuitem', { name: item }));
}

describe('the Export button of the trade log', () => {
  it('asks for the whole of the selected filter (days and symbols) and saves the file under the days as they were picked', async () => {
    const calls = stubFetch({
      ...baseRoutes(),
      // the server names its answer by UTC days: for a viewer at UTC+7 the first one is the day before
      [EXPORT]: () =>
        file(
          '{"trades":[]}',
          'application/json',
          'ztrader-trades_2026-11-30_2026-12-07_EURUSD+XAUUSD.json',
          254,
        ),
    });
    // 1 to 7 December as a viewer at UTC+7 picks them: from local midnight to local midnight
    const from = Date.parse('2026-12-01T00:00:00.000+07:00');
    const to = Date.parse('2026-12-08T00:00:00.000+07:00');
    // a viewer reads the trade log, so a viewer may export it
    renderCard(
      <TradeExport
        range={{ from, to }}
        days={{ from: '2026-12-01', to: '2026-12-07' }}
        symbol="EURUSD,XAUUSD"
      />,
      'viewer',
    );
    await pick(/Full data \(JSON\)/);
    await waitFor(() => {
      expect(saved).toHaveBeenCalledTimes(1);
    });
    const asked = calls.find((c) =>
      c.url.startsWith('/api/dashboard/trades/export'),
    )!;
    const query = new URL(asked.url, 'http://x').searchParams;
    expect(Object.fromEntries(query)).toEqual({
      format: 'json',
      from: String(from),
      to: String(to),
      symbol: 'EURUSD,XAUUSD',
    });
    expect(asked.method).toBe('GET');
    const [blob, name] = saved.mock.calls[0]!;
    expect(name).toBe(
      'ztrader-trades_2026-12-01_2026-12-07_EURUSD+XAUUSD.json',
    );
    expect(await blob.text()).toBe('{"trades":[]}');
    expect(
      await screen.findByText(
        'Exported 254 trades to ztrader-trades_2026-12-01_2026-12-07_EURUSD+XAUUSD.json',
      ),
    ).toBeVisible();
  });

  it('the file name follows the days and the instruments of the filter', () => {
    expect(exportName({ from: '', to: '' }, '')).toBe(
      'ztrader-trades_all-days_all-symbols',
    );
    expect(exportName({ from: '2026-12-01', to: '' }, 'XAUUSD')).toBe(
      'ztrader-trades_2026-12-01_now_XAUUSD',
    );
    expect(exportName({ from: '', to: '2026-12-07' }, 'XAUUSD,EURUSD')).toBe(
      'ztrader-trades_start_2026-12-07_EURUSD+XAUUSD',
    );
    // a name the ledger holds for a symbol without a profile: nothing that could leave the folder
    expect(exportName({ from: '', to: '' }, '#3,../x')).toBe(
      'ztrader-trades_all-days_3+..x',
    );
  });

  it('with no filter it asks for everything, and the spreadsheet form is CSV', async () => {
    const calls = stubFetch({
      ...baseRoutes(),
      [EXPORT]: () =>
        file(
          'position_id,symbol\r\n1,XAUUSD\r\n',
          'text/csv; charset=utf-8',
          'ztrader-trades_all-days_all-symbols.csv',
          1,
        ),
    });
    renderCard(
      <TradeExport range={{}} days={{ from: '', to: '' }} symbol="" />,
      'viewer',
    );
    await pick(/Spreadsheet \(CSV\)/);
    await waitFor(() => {
      expect(saved).toHaveBeenCalledTimes(1);
    });
    const asked = calls.find((c) =>
      c.url.startsWith('/api/dashboard/trades/export'),
    )!;
    expect(asked.url).toBe('/api/dashboard/trades/export?format=csv');
    expect(saved.mock.calls[0]![1]).toBe(
      'ztrader-trades_all-days_all-symbols.csv',
    );
    expect(await saved.mock.calls[0]![0].text()).toBe(
      'position_id,symbol\r\n1,XAUUSD\r\n',
    );
  });

  it('says so when the server cut the export at its row limit', async () => {
    stubFetch({
      ...baseRoutes(),
      [EXPORT]: () =>
        file(
          '{}',
          'application/json',
          'ztrader-trades_all-days_all-symbols.json',
          5000,
          true,
        ),
    });
    renderCard(
      <TradeExport range={{}} days={{ from: '', to: '' }} symbol="" />,
      'viewer',
    );
    await pick(/Full data \(JSON\)/);
    expect(
      await screen.findByText(
        /Exported 5000 trades .* cut at the newest 5,000/,
      ),
    ).toBeVisible();
  });

  it('a failed export saves nothing and says why', async () => {
    stubFetch({
      ...baseRoutes(),
      [EXPORT]: () =>
        json(
          { statusCode: 500, message: 'internal error — see the service log' },
          500,
        ),
    });
    renderCard(
      <TradeExport range={{}} days={{ from: '', to: '' }} symbol="" />,
      'viewer',
    );
    await pick(/Full data \(JSON\)/);
    expect(
      await screen.findByText(
        'The export failed: internal error — see the service log',
      ),
    ).toBeVisible();
    expect(saved).not.toHaveBeenCalled();
    // the button is back for another try
    expect(screen.getByRole('button', { name: 'Export' })).toBeEnabled();
  });

  it('sits in the toolbar of the trade log and exports the instruments picked there', async () => {
    const calls = stubFetch({
      ...baseRoutes(),
      'GET /api/dashboard/trades': {
        trades: [],
        summary: { open: 0, closed: 0, wins: 0, net_usd: 0, gross_usd: 0 },
        symbols: ['EURUSD', 'XAUUSD'],
        next_before: null,
      },
      [EXPORT]: () =>
        file(
          '{}',
          'application/json',
          'ztrader-trades_all-days_XAUUSD.json',
          0,
        ),
    });
    renderCard(<TradeLog />, 'viewer');
    const user = userEvent.setup();
    await user.click(await screen.findByRole('button', { name: 'XAUUSD' }));
    await pick(/Full data \(JSON\)/);
    await waitFor(() => {
      expect(saved).toHaveBeenCalledTimes(1);
    });
    const asked = calls.find((c) =>
      c.url.startsWith('/api/dashboard/trades/export'),
    )!;
    expect(asked.url).toBe(
      '/api/dashboard/trades/export?format=json&symbol=XAUUSD',
    );
    expect(saved.mock.calls[0]![1]).toBe('ztrader-trades_all-days_XAUUSD.json');
  });
});
