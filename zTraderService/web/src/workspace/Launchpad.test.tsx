import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { Panel } from '../components/Panel';
import { terminalStore, type WorkspaceId } from '../shell/terminalStore';
import { AppThemeProvider } from '../theme/AppThemeProvider';
import { Launchpad } from './Launchpad';
import { DEFAULT_LAYOUTS } from './layouts';

// the panels themselves have their own tests: here each one is a title and a line of text
const TITLES: Record<string, string> = {
  chart: 'Chart',
  execution: 'Execution control',
  modes: 'Analysis rounds',
  positions: 'Open positions',
  activity: 'System log',
  news: 'News',
  history: 'Trade history',
  ai: 'AI decision',
  riskToday: 'Risk today',
  profiles: 'Risk profiles',
  riskForm: 'Risk limits',
  health: 'System health',
  archive: 'Recent rounds',
};
vi.mock('./panels', () => ({
  PANELS: Object.fromEntries(
    Object.entries({
      chart: 'Chart',
      execution: 'Execution control',
      modes: 'Analysis rounds',
      positions: 'Open positions',
      activity: 'System log',
      news: 'News',
      history: 'Trade history',
      ai: 'AI decision',
      riskToday: 'Risk today',
      profiles: 'Risk profiles',
      riskForm: 'Risk limits',
      health: 'System health',
      archive: 'Recent rounds',
    }).map(([id, title]) => [
      id,
      { title, render: () => <div>{`body of ${id}`}</div> },
    ]),
  ),
}));

afterEach(() => {
  terminalStore.reset();
});

const WORKSPACES: readonly WorkspaceId[] = ['trader', 'ai', 'risk', 'ops'];
const show = (workspace: WorkspaceId) => {
  terminalStore.set({ workspace });
  return render(
    <AppThemeProvider>
      <Launchpad />
    </AppThemeProvider>,
  );
};
/** the grid item a panel sits in: its inline height is what the grid gave it */
const tile = (title: string) => {
  const el = screen.getByRole('region', { name: title }).parentElement;
  if (!el) throw new Error(`no grid item for ${title}`);
  return el;
};
/** 30 px a row and 8 px between rows */
const px = (rows: number) => `${rows * 30 + (rows - 1) * 8}px`;
const saved = (ws: WorkspaceId) =>
  Object.fromEntries(
    (terminalStore.get().layouts[ws] ?? DEFAULT_LAYOUTS[ws]).map((l) => [
      l.i,
      l,
    ]),
  );

describe('Launchpad: every panel folds down to its title bar', () => {
  it.each(WORKSPACES)(
    'workspace %s: every panel has the fold button, and folds',
    async (ws) => {
      show(ws);
      for (const l of DEFAULT_LAYOUTS[ws]) {
        const title = TITLES[l.i] ?? '';
        const panel = screen.getByRole('region', { name: title });
        expect(
          within(panel).getByRole('button', { name: `Fold ${title}` }),
        ).toHaveAttribute('aria-expanded', 'true');
        expect(within(panel).getByText(`body of ${l.i}`)).toBeInTheDocument();
        expect(tile(title).style.height).toBe(px(l.h));
      }
      // fold them all, one after the other
      for (const l of DEFAULT_LAYOUTS[ws]) {
        const title = TITLES[l.i] ?? '';
        await userEvent.click(
          screen.getByRole('button', { name: `Fold ${title}` }),
        );
        expect(screen.queryByText(`body of ${l.i}`)).not.toBeInTheDocument();
        expect(
          screen.getByRole('button', { name: `Unfold ${title}` }),
        ).toHaveAttribute('aria-expanded', 'false');
        await waitFor(() => {
          expect(tile(title).style.height).toBe(px(1));
        });
      }
      expect(terminalStore.get().folded).toEqual(
        DEFAULT_LAYOUTS[ws].map((l) => `terminal:${ws}:${l.i}`),
      );
      // the height every panel had is still on record: it comes back
      for (const l of DEFAULT_LAYOUTS[ws])
        expect(saved(ws)[l.i]?.h, l.i).toBe(l.h);
      for (const l of DEFAULT_LAYOUTS[ws]) {
        const title = TITLES[l.i] ?? '';
        await userEvent.click(
          screen.getByRole('button', { name: `Unfold ${title}` }),
        );
        expect(screen.getByText(`body of ${l.i}`)).toBeInTheDocument();
      }
      expect(terminalStore.get().folded).toEqual([]);
      await waitFor(() => {
        for (const l of DEFAULT_LAYOUTS[ws])
          expect(tile(TITLES[l.i] ?? '').style.height, l.i).toBe(px(l.h));
      });
      // and every panel is back where it was
      await waitFor(() => {
        for (const l of DEFAULT_LAYOUTS[ws])
          expect(saved(ws)[l.i], l.i).toEqual(l);
      });
    },
  );

  it('a folded panel gives its room to the one below, and takes it back when unfolded', async () => {
    show('trader');
    // the chart is 13 rows at the top left, the analysis rounds sit right under it
    expect(saved('trader').modes?.y).toBe(13);
    await userEvent.click(screen.getByRole('button', { name: 'Fold Chart' }));
    await waitFor(() => {
      expect(saved('trader').modes?.y).toBe(1);
    });
    expect(saved('trader').chart).toEqual({
      i: 'chart',
      x: 0,
      y: 0,
      w: 8,
      h: 13,
    });
    expect(tile('Chart').style.height).toBe(px(1));
    expect(tile('Analysis rounds').style.height).toBe(px(8));
    // the panels beside it did not move
    expect(saved('trader').execution).toEqual(DEFAULT_LAYOUTS.trader[1]);
    expect(saved('trader').riskToday).toEqual(DEFAULT_LAYOUTS.trader[2]);

    await userEvent.click(screen.getByRole('button', { name: 'Unfold Chart' }));
    await waitFor(() => {
      expect(saved('trader').modes?.y).toBe(13);
    });
    expect(tile('Chart').style.height).toBe(px(13));
    for (const l of DEFAULT_LAYOUTS.trader)
      expect(saved('trader')[l.i], l.i).toEqual(l);
  });

  it('what is folded is remembered, and belongs to its workspace', async () => {
    const first = show('trader');
    await userEvent.click(
      screen.getByRole('button', { name: 'Fold System log' }),
    );
    expect(terminalStore.get().folded).toEqual(['terminal:trader:activity']);
    expect(
      (
        JSON.parse(localStorage.getItem('zt:terminal:v1') ?? '{}') as {
          folded?: string[];
        }
      ).folded,
    ).toEqual(['terminal:trader:activity']);
    first.unmount();

    // the same panel in another workspace is not folded
    const ops = show('ops');
    expect(screen.getByText('body of activity')).toBeInTheDocument();
    expect(
      screen.getByRole('button', { name: 'Fold System log' }),
    ).toBeInTheDocument();
    ops.unmount();

    // back in the first one it still is
    show('trader');
    expect(screen.queryByText('body of activity')).not.toBeInTheDocument();
    expect(
      screen.getByRole('button', { name: 'Unfold System log' }),
    ).toBeInTheDocument();
    expect(tile('System log').style.height).toBe(px(1));
    expect(screen.getByText('body of chart')).toBeInTheDocument();
  });

  it('a layout saved before folding existed opens with every panel unfolded', () => {
    localStorage.setItem(
      'zt:terminal:v1',
      JSON.stringify({ workspace: 'risk', folded: 'everything' }),
    );
    terminalStore.set({ workspace: 'risk' });
    expect(terminalStore.get().folded).toEqual([]);
    show('risk');
    for (const l of DEFAULT_LAYOUTS.risk)
      expect(screen.getByText(`body of ${l.i}`)).toBeInTheDocument();
  });
});

describe('Panel', () => {
  it('has no fold button unless the caller can fold it', () => {
    render(
      <AppThemeProvider>
        <Panel title="Plain">inside</Panel>
      </AppThemeProvider>,
    );
    expect(screen.getByText('inside')).toBeInTheDocument();
    expect(screen.queryByRole('button')).not.toBeInTheDocument();
  });

  it('folded, only the title bar and its actions are left', async () => {
    const onFold = vi.fn();
    render(
      <AppThemeProvider>
        <Panel
          title="Tools"
          folded
          onFold={onFold}
          actions={<button type="button">Refresh</button>}
        >
          inside
        </Panel>
      </AppThemeProvider>,
    );
    expect(screen.getByRole('heading', { name: 'Tools' })).toBeInTheDocument();
    expect(screen.queryByText('inside')).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Refresh' })).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: 'Unfold Tools' }));
    expect(onFold).toHaveBeenCalledTimes(1);
  });
});
