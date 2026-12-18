import { screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';
import { baseRoutes } from '../test/fixtures';
import { stubFetch } from '../test/fetchStub';
import { renderApp } from '../test/renderApp';

/** the nearest box around `el` that scrolls */
function scroller(el: HTMLElement): HTMLElement | null {
  for (let p = el.parentElement; p; p = p.parentElement)
    if (getComputedStyle(p).overflow === 'auto') return p;
  return null;
}

const TABS: [string, string][] = [
  ['Risk profiles', 'Risk profiles'],
  ['Risk limits', 'Risk limits'],
  ['AI decision', 'AI decision settings'],
  ['cTrader account', 'cTrader account'],
  ['Data access keys', 'Data access keys'],
  ['Appearance', 'Appearance'],
];

describe('the Settings page', () => {
  it('no panel is held to the height of the frame: what does not fit is reached by scrolling the page', async () => {
    stubFetch(baseRoutes());
    renderApp('/settings', 'admin');
    for (const [tab, title] of TABS) {
      await userEvent.click(await screen.findByRole('tab', { name: tab }));
      const main = screen.getByRole('main');
      const panel = within(main).getByRole('region', { name: title });
      // a panel clips what overflows it, so at the frame's height the rest could not be reached at all
      expect(panel).toHaveStyle({ overflow: 'hidden' });
      expect(panel).toHaveStyle({ height: 'auto' });
      // the scroll bar belongs to the page body around it
      const body = scroller(panel);
      expect(body).not.toBe(main);
      expect(main).toContainElement(body);
    }
  });
});
