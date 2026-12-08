import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it } from 'vitest';
import { AppThemeProvider } from '../../theme/AppThemeProvider';
import { RISK_FIELDS } from '../risk/riskFields';
import { RiskGuideButton } from './RiskGuideButton';
import {
  exampleRows,
  GUIDE_FIELD_KEYS,
  GUIDE_LANG_KEY,
  guideFieldLabel,
  RISK_GUIDE,
} from './riskGuide';

describe('the guide to setting risk', () => {
  beforeEach(() => {
    localStorage.removeItem(GUIDE_LANG_KEY);
  });

  it('opens from the question mark, switches to Thai, remembers it, and closes', async () => {
    const user = userEvent.setup();
    const view = render(
      <AppThemeProvider>
        <RiskGuideButton />
      </AppThemeProvider>,
    );
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: 'How to set risk' }));
    const dialog = await screen.findByRole('dialog', {
      name: 'How to set risk',
    });
    expect(within(dialog).getByText('Account floor')).toBeInTheDocument();
    // the worked example: $12 on a 17.1-pip stop is 0.07 lot
    const row = within(dialog).getByText('$12').closest('tr');
    expect(row).toHaveTextContent('0.07');
    expect(row).toHaveTextContent('−$11.97');
    expect(row).toHaveTextContent('+$20.86');

    // Close sits in the title row after the language buttons, not on top of them
    const languages = within(dialog).getByRole('group', { name: 'Language' });
    const close = within(dialog).getByRole('button', { name: 'Close' });
    expect(close.parentElement).toBe(languages.parentElement);
    expect(
      languages.compareDocumentPosition(close) &
        Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy();
    expect(close).not.toHaveStyle({ position: 'absolute' });

    await user.click(within(dialog).getByRole('button', { name: 'ไทย' }));
    expect(
      await screen.findByRole('dialog', { name: 'วิธีตั้งค่าความเสี่ยง' }),
    ).toBeInTheDocument();
    expect(localStorage.getItem(GUIDE_LANG_KEY)).toBe('th');
    // names on the screen stay as the screen shows them
    expect(within(dialog).getByText('Account floor')).toBeInTheDocument();

    await user.click(within(dialog).getByRole('button', { name: 'Close' }));
    await waitFor(() => {
      expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    });

    // opened again, on a fresh mount: still Thai
    view.unmount();
    render(
      <AppThemeProvider>
        <RiskGuideButton />
      </AppThemeProvider>,
    );
    await user.click(screen.getByRole('button', { name: 'How to set risk' }));
    expect(
      await screen.findByRole('dialog', { name: 'วิธีตั้งค่าความเสี่ยง' }),
    ).toBeInTheDocument();
  });

  it('explains every field of the Risk limits form, in both languages', () => {
    for (const f of RISK_FIELDS) {
      const key = f.key.startsWith('max_lot_') ? 'max_lot' : f.key;
      expect(GUIDE_FIELD_KEYS as readonly string[], f.key).toContain(key);
    }
    for (const key of GUIDE_FIELD_KEYS) {
      expect(guideFieldLabel(key), key).not.toBe(key);
      expect(RISK_GUIDE.en.fields.text[key].length, key).toBeGreaterThan(10);
      expect(RISK_GUIDE.th.fields.text[key].length, key).toBeGreaterThan(10);
    }
    expect(RISK_GUIDE.th.ways.items).toHaveLength(
      RISK_GUIDE.en.ways.items.length,
    );
    expect(RISK_GUIDE.th.notes.items).toHaveLength(
      RISK_GUIDE.en.notes.items.length,
    );
  });

  it('the example shows the lot the bot sends: the nearest step, never over 1.2 x the risk', () => {
    expect(exampleRows().map((r) => [r.risk, r.lot])).toEqual([
      [2, 0.01],
      [6, 0.04],
      [12, 0.07],
      [20, 0.12],
    ]);
    for (const r of exampleRows())
      expect(r.atStop).toBeLessThanOrEqual(r.risk * 1.2);
  });
});
