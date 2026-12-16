import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';
import type { WindowMode } from '../../api/types';
import { baseRoutes, settings } from '../../test/fixtures';
import { json, stubFetch } from '../../test/fetchStub';
import { renderCard } from '../../test/renderWithProviders';
import { WindowClose } from './WindowClose';

const SAVE = 'POST /api/dashboard/settings';
const GET = 'GET /api/dashboard/settings';
const pressed = (group: HTMLElement, name: string) =>
  within(group).getByRole('button', { name }).getAttribute('aria-pressed');
const row = (mode: WindowMode) =>
  screen.getByRole('group', {
    name: `Waiting ${mode} orders when the window closes`,
  });

/** a server that keeps what is saved */
function server(start: WindowMode[]) {
  let on = start;
  return {
    ...baseRoutes(),
    [GET]: () => json(settings({ cancel_at_window_close: on })),
    [SAVE]: (req: { body: unknown }) => {
      on = (req.body as { cancel_at_window_close: WindowMode[] })
        .cancel_at_window_close;
      return json(settings({ cancel_at_window_close: on }));
    },
  };
}
const posted = (calls: { method: string; body?: unknown }[]) =>
  calls.filter((c) => c.method === 'POST').map((c) => c.body);

describe('when a window closes', () => {
  it('keeps the waiting orders by default, and says what that means and that cancelling is not measured', async () => {
    stubFetch(baseRoutes());
    renderCard(<WindowClose modes={['intraday', 'swing']} />);
    expect(await screen.findByText('When a window closes')).toBeInTheDocument();
    expect(pressed(row('intraday'), 'Keep')).toBe('true');
    expect(pressed(row('intraday'), 'Cancel')).toBe('false');
    expect(
      screen.getByText('an intraday stop order waits up to two hours'),
    ).toBeInTheDocument();
    expect(
      screen.getByText(/A window stops new orders only\./),
    ).toBeInTheDocument();
    expect(
      screen.getByText(/Open positions are never\s+touched by this/),
    ).toBeInTheDocument();
    expect(
      screen.getByText(/Not measured: the replay keeps/),
    ).toBeInTheDocument();
    // swing has no window: no row for it, and none for scalp while it is not selected
    expect(screen.getAllByRole('group')).toHaveLength(1);
  });

  it('only the modes that have windows and are selected get a row; with none there is nothing to show', async () => {
    stubFetch(baseRoutes());
    const both = renderCard(
      <WindowClose modes={['scalp', 'intraday', 'swing', 'position']} />,
    );
    await screen.findByText('When a window closes');
    expect(screen.getAllByRole('group')).toHaveLength(2);
    expect(pressed(row('scalp'), 'Keep')).toBe('true');
    both.unmount();
    const none = renderCard(<WindowClose modes={['swing', 'position']} />);
    await waitFor(() => {
      expect(none.container).toBeEmptyDOMElement();
    });
  });

  it('an operator switches one mode to cancel and back; the other mode keeps what it had', async () => {
    const calls = stubFetch(server(['scalp']));
    renderCard(<WindowClose modes={['scalp', 'intraday']} />);
    await screen.findByText('When a window closes');
    expect(pressed(row('scalp'), 'Cancel')).toBe('true');
    expect(pressed(row('intraday'), 'Keep')).toBe('true');
    await userEvent.click(
      within(row('intraday')).getByRole('button', { name: 'Cancel' }),
    );
    await waitFor(() => {
      expect(posted(calls)).toEqual([
        { cancel_at_window_close: ['scalp', 'intraday'] },
      ]);
    });
    await waitFor(() => {
      expect(pressed(row('intraday'), 'Cancel')).toBe('true');
    });
    // pressing what is already chosen saves nothing
    await userEvent.click(
      within(row('intraday')).getByRole('button', { name: 'Cancel' }),
    );
    expect(posted(calls)).toHaveLength(1);
    await userEvent.click(
      within(row('scalp')).getByRole('button', { name: 'Keep' }),
    );
    await waitFor(() => {
      expect(posted(calls)[1]).toEqual({
        cancel_at_window_close: ['intraday'],
      });
    });
    await userEvent.click(
      within(row('intraday')).getByRole('button', { name: 'Keep' }),
    );
    await waitFor(() => {
      expect(posted(calls)[2]).toEqual({ cancel_at_window_close: [] });
    });
  });

  it('a viewer sees the setting and cannot change it', async () => {
    const calls = stubFetch(server(['intraday']));
    renderCard(<WindowClose modes={['intraday']} />, 'viewer');
    await screen.findByText('When a window closes');
    expect(pressed(row('intraday'), 'Cancel')).toBe('true');
    for (const b of within(row('intraday')).getAllByRole('button'))
      expect(b).toBeDisabled();
    expect(calls.some((c) => c.method === 'POST')).toBe(false);
  });

  it('a server from before the setting does not send it: nothing is shown', async () => {
    const old = settings();
    delete old.cancel_at_window_close;
    stubFetch({ ...baseRoutes(), [GET]: old });
    const view = renderCard(<WindowClose modes={['intraday', 'scalp']} />);
    await waitFor(() => {
      expect(view.container).toBeEmptyDOMElement();
    });
    expect(screen.queryByText('When a window closes')).not.toBeInTheDocument();
  });
});
