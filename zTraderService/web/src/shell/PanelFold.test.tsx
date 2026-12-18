import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { Role } from '../api/types';
import { Panel } from '../components/Panel';
import { baseRoutes } from '../test/fixtures';
import { stubFetch } from '../test/fetchStub';
import { renderApp } from '../test/renderApp';
import { AppThemeProvider } from '../theme/AppThemeProvider';
import { terminalStore } from './terminalStore';

// the chart draws on a canvas, which this test has no use for: here it is a line of text
vi.mock('../features/chart/ChartView', () => ({
  ChartView: () => <div>the chart</div>,
}));

afterEach(() => {
  terminalStore.reset();
});

/**
 * Fold and unfold the panel called `name` inside `area`, and check each step: folded, only its
 * title bar is left and the fold is remembered under `id`; unfolded, its body is back.
 */
async function foldAndBack(
  area: HTMLElement,
  name: string | RegExp,
  id: string,
) {
  const user = userEvent.setup();
  const panel = await within(area).findByRole('region', { name });
  const label = panel.getAttribute('aria-label') ?? '';
  expect(panel.children).toHaveLength(2);
  const fold = within(panel).getByRole('button', { name: `Fold ${label}` });
  expect(fold).toHaveAttribute('aria-expanded', 'true');
  await user.click(fold);
  const unfold = within(panel).getByRole('button', {
    name: `Unfold ${label}`,
  });
  expect(unfold).toHaveAttribute('aria-expanded', 'false');
  // the title bar only, and no higher than it
  expect(panel.children).toHaveLength(1);
  expect(panel).toHaveStyle({ height: 'auto', alignSelf: 'start' });
  expect(terminalStore.get().folded).toEqual([id]);
  await user.click(unfold);
  expect(panel.children).toHaveLength(2);
  expect(terminalStore.get().folded).toEqual([]);
}

interface Page {
  path: string;
  role: Role;
  /** a tab to open first (null: the page has none), then the panels shown: [name, fold id] */
  steps: [tab: string | null, panels: [string | RegExp, string][]][];
}

const PAGES: Page[] = [
  {
    path: '/chart',
    role: 'viewer',
    steps: [
      [
        null,
        [
          ['Chart', 'chart:chart'],
          ['Analysis rounds', 'chart:rounds'],
        ],
      ],
    ],
  },
  {
    path: '/strategy',
    role: 'viewer',
    steps: [
      [
        null,
        [
          ['Strategy control', 'strategy:control'],
          ['Market (strategy feed)', 'strategy:market'],
          ['Strategy log', 'strategy:log'],
        ],
      ],
    ],
  },
  {
    path: '/trades',
    role: 'viewer',
    steps: [
      ['Open positions', [['Open positions', 'trades:positions']]],
      ['Trade log (all)', [['Trade log · every instrument', 'trades:log']]],
      ['Analytics (30 days)', [['Closed trades', 'trades:history']]],
      ['Why no trade', [['Why the bot did or did not trade', 'trades:why']]],
    ],
  },
  {
    path: '/news',
    role: 'viewer',
    steps: [[null, [['Headlines', 'news:headlines']]]],
  },
  {
    path: '/settings',
    role: 'admin',
    steps: [
      ['Risk profiles', [['Risk profiles', 'settings:profiles']]],
      ['Risk limits', [['Risk limits', 'settings:limits']]],
      ['AI decision', [['AI decision settings', 'settings:ai']]],
      ['cTrader account', [['cTrader account', 'settings:ctrader']]],
      ['Data access keys', [['Data access keys', 'settings:datakeys']]],
      ['Appearance', [['Appearance', 'settings:appearance']]],
    ],
  },
  {
    path: '/account',
    role: 'operator',
    steps: [
      [
        null,
        [
          ['Profile', 'account:profile'],
          ['Signed-in devices', 'account:devices'],
          ['Change password', 'account:password'],
        ],
      ],
    ],
  },
  {
    path: '/archive',
    role: 'viewer',
    steps: [[null, [['Rounds', 'archive:rounds']]]],
  },
  {
    path: '/admin/users',
    role: 'admin',
    steps: [[null, [['All users', 'admin:users']]]],
  },
  {
    path: '/admin/audit',
    role: 'admin',
    steps: [[null, [[/^Events \(/, 'admin:audit']]]],
  },
];

describe('every panel of every page folds down to its title bar', () => {
  it.each(PAGES)('$path', async ({ path, role, steps }) => {
    stubFetch({
      ...baseRoutes(),
      'GET /api/auth/sessions': [],
      'GET /api/admin/users': [],
      'GET /api/admin/audit': [],
    });
    renderApp(path, role);
    const main = await screen.findByRole('main');
    for (const [tab, panels] of steps) {
      if (tab)
        await userEvent.click(await screen.findByRole('tab', { name: tab }));
      for (const [name, id] of panels) await foldAndBack(main, name, id);
    }
  });

  it('the panels of the context rail, next to any page', async () => {
    stubFetch(baseRoutes());
    renderApp('/news', 'viewer');
    const rail = await screen.findByRole('complementary', { name: 'Context' });
    await foldAndBack(rail, 'Risk today', 'rail:risk');
    await foldAndBack(rail, 'Open positions', 'rail:positions');
    await foldAndBack(rail, 'News', 'rail:news');
  });

  it('a folded panel of the rail stops asking for a share of its height', async () => {
    stubFetch(baseRoutes());
    renderApp('/news', 'viewer');
    const rail = await screen.findByRole('complementary', { name: 'Context' });
    const slot = () =>
      within(rail).getByRole('region', { name: 'News' }).parentElement!;
    expect(slot()).toHaveStyle({ flexGrow: '1' });
    await userEvent.click(
      within(rail).getByRole('button', { name: 'Fold News' }),
    );
    expect(slot()).toHaveStyle({ flexGrow: '0', flexShrink: '0' });
    // the panel above keeps its share and so takes the room
    expect(
      within(rail).getByRole('region', { name: 'Open positions' })
        .parentElement,
    ).toHaveStyle({ flexGrow: '1' });
  });

  it('what is folded stays folded on the next visit', async () => {
    terminalStore.set({ folded: ['news:headlines'] });
    stubFetch(baseRoutes());
    renderApp('/news', 'viewer');
    const main = await screen.findByRole('main');
    const panel = await within(main).findByRole('region', {
      name: 'Headlines',
    });
    expect(panel.children).toHaveLength(1);
    expect(
      within(panel).getByRole('button', { name: 'Unfold Headlines' }),
    ).toBeInTheDocument();
    // the same headlines in the rail are another panel: still open
    const rail = screen.getByRole('complementary', { name: 'Context' });
    await waitFor(() => {
      expect(
        within(rail).getByRole('region', { name: 'News' }).children,
      ).toHaveLength(2);
    });
  });
});

describe('Panel that folds by itself', () => {
  it('folds under its id, and two panels with different ids fold apart', async () => {
    render(
      <AppThemeProvider>
        <Panel title="Notes" foldId="t:notes">
          the notes
        </Panel>
        <Panel title="Tools" foldId="t:tools">
          the tools
        </Panel>
      </AppThemeProvider>,
    );
    await userEvent.click(screen.getByRole('button', { name: 'Fold Notes' }));
    expect(screen.queryByText('the notes')).not.toBeInTheDocument();
    expect(screen.getByText('the tools')).toBeInTheDocument();
    expect(terminalStore.get().folded).toEqual(['t:notes']);
    await userEvent.click(screen.getByRole('button', { name: 'Unfold Notes' }));
    expect(screen.getByText('the notes')).toBeInTheDocument();
  });

  it('a caller that folds it itself is not overruled by the id', async () => {
    const onFold = vi.fn();
    render(
      <AppThemeProvider>
        <Panel title="Notes" foldId="t:notes" onFold={onFold}>
          the notes
        </Panel>
      </AppThemeProvider>,
    );
    await userEvent.click(screen.getByRole('button', { name: 'Fold Notes' }));
    expect(onFold).toHaveBeenCalledTimes(1);
    expect(terminalStore.get().folded).toEqual([]);
    expect(screen.getByText('the notes')).toBeInTheDocument();
  });
});
