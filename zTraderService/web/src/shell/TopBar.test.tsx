import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';
import { baseRoutes } from '../test/fixtures';
import { stubFetch } from '../test/fetchStub';
import { renderApp } from '../test/renderApp';

const FILE = '20261214_220041_intraday.json';

describe('breadcrumb in the top bar', () => {
  it('from an archive round every step leads back: its mode, the archive, home', async () => {
    const calls = stubFetch({
      ...baseRoutes(),
      [`GET /api/dashboard/archive/intraday/${FILE}`]: { mode: 'intraday' },
    });
    const { router } = renderApp(`/archive/intraday/${FILE}`);
    const user = userEvent.setup();
    const crumbs = () =>
      within(screen.getByRole('navigation', { name: 'Breadcrumb' }));
    const here = () => router.state.location;

    // the round itself is where the reader is: named, not a link
    await screen.findByRole('heading', { name: 'Archive round' });
    expect(crumbs().getByText(FILE)).toHaveAttribute('aria-current', 'page');
    expect(
      crumbs().queryByRole('link', { name: FILE }),
    ).not.toBeInTheDocument();
    expect(
      crumbs()
        .getAllByRole('link')
        .map((a) => a.textContent),
    ).toEqual(['Home', 'Archive', 'intraday']);

    // the mode: the list of that mode's rounds
    await user.click(crumbs().getByRole('link', { name: 'intraday' }));
    await waitFor(() => {
      expect(here().pathname).toBe('/archive');
    });
    expect(here().search).toEqual({ mode: 'intraday' });
    await waitFor(() => {
      expect(calls.some((c) => c.url.includes('/archive?mode=intraday'))).toBe(
        true,
      );
    });
    // there the mode is the last step, and "Archive" drops it
    expect(crumbs().getByText('intraday')).toHaveAttribute(
      'aria-current',
      'page',
    );
    await user.click(crumbs().getByRole('link', { name: 'Archive' }));
    await waitFor(() => {
      expect(here().search).toEqual({});
    });
    expect(here().pathname).toBe('/archive');
    expect(crumbs().getByText('Archive')).toHaveAttribute(
      'aria-current',
      'page',
    );

    await user.click(crumbs().getByRole('link', { name: 'Home' }));
    await waitFor(() => {
      expect(here().pathname).toBe('/');
    });
    expect(crumbs().getByText('Terminal')).toHaveAttribute(
      'aria-current',
      'page',
    );
  });
});
