import { screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it } from 'vitest';
import { terminalStore } from '../shell/terminalStore';
import { baseRoutes } from '../test/fixtures';
import { stubFetch } from '../test/fetchStub';
import { renderApp } from '../test/renderApp';

// what is minimized is a saved preference: every test starts with every panel open
afterEach(() => {
  terminalStore.reset();
});

const TABS: [string, string[]][] = [
  ['Trader', ['Execution control', 'Analysis rounds', 'System log']],
  ['AI', ['AI decision settings', 'Latest AI answers']],
  ['Risk', ['Risk profiles', 'Risk today', 'Risk limits']],
  [
    'System',
    ['Feed health', 'Kill switch', 'Recent rounds', 'System messages'],
  ],
];

/** an open panel of the page, by its Minimize button (the context rail has panels of the same name) */
const panel = (title: string) =>
  screen.queryByRole('button', { name: `Minimize ${title}` });
const dock = () =>
  screen.queryByRole('navigation', { name: 'Minimized panels' });

describe('the panels of the Bot page', () => {
  it('every panel of every tab can be minimized', async () => {
    stubFetch(baseRoutes());
    renderApp('/bot', 'viewer');
    for (const [tab, titles] of TABS) {
      await userEvent.click(await screen.findByRole('tab', { name: tab }));
      for (const title of titles) {
        const button = panel(title);
        expect(button).toBeInTheDocument();
        // it sits in the title bar of the panel it minimizes
        expect(button!.closest('section')).toHaveAccessibleName(title);
      }
      expect(
        screen.getAllByRole('button', { name: /^Minimize / }),
      ).toHaveLength(titles.length);
    }
  });

  it('a minimized panel is never closed: it waits in the bar above, on every visit, and one click brings it back', async () => {
    stubFetch(baseRoutes());
    const first = renderApp('/bot', 'viewer');
    await userEvent.click(
      await screen.findByRole('button', { name: 'Minimize Execution control' }),
    );
    expect(panel('Execution control')).toBeNull();
    // the others stay open
    expect(panel('Analysis rounds')).toBeInTheDocument();
    expect(panel('System log')).toBeInTheDocument();
    expect(
      within(dock()!).getByRole('button', { name: 'Expand Execution control' }),
    ).toBeInTheDocument();

    // another tab has its own panels and nothing minimized
    await userEvent.click(screen.getByRole('tab', { name: 'AI' }));
    expect(dock()).toBeNull();
    expect(panel('AI decision settings')).toBeInTheDocument();
    await userEvent.click(screen.getByRole('tab', { name: 'Trader' }));
    expect(panel('Execution control')).toBeNull();
    expect(
      within(dock()!).getByRole('button', { name: 'Expand Execution control' }),
    ).toBeInTheDocument();

    // after a reload of the page as well
    first.unmount();
    renderApp('/bot', 'viewer');
    await userEvent.click(
      await screen.findByRole('button', { name: 'Expand Execution control' }),
    );
    expect(panel('Execution control')).toBeInTheDocument();
    expect(dock()).toBeNull();
    expect(terminalStore.get().minimized).toEqual([]);
  });

  it('with every panel of a tab minimized the bar still holds them all', async () => {
    stubFetch(baseRoutes());
    renderApp('/bot', 'viewer');
    await userEvent.click(await screen.findByRole('tab', { name: 'AI' }));
    for (const title of ['AI decision settings', 'Latest AI answers'])
      await userEvent.click(
        screen.getByRole('button', { name: `Minimize ${title}` }),
      );
    expect(panel('AI decision settings')).toBeNull();
    expect(panel('Latest AI answers')).toBeNull();
    expect(
      screen.getByText(/Every panel here is minimized/),
    ).toBeInTheDocument();
    expect(within(dock()!).getAllByRole('button')).toHaveLength(2);
    await userEvent.click(
      within(dock()!).getByRole('button', { name: 'Expand Latest AI answers' }),
    );
    expect(panel('Latest AI answers')).toBeInTheDocument();
    expect(screen.queryByText(/Every panel here is minimized/)).toBeNull();
    expect(within(dock()!).getAllByRole('button')).toHaveLength(1);
  });
});
