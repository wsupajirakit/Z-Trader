import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';
import { baseRoutes, session, status } from '../test/fixtures';
import { stubFetch } from '../test/fetchStub';
import { renderApp } from '../test/renderApp';
import { stampBuild } from '../test/stampBuild';

const SERVER = {
  version: '1.1.0',
  commit: 'abc1234',
  built_at: '2026-11-27T10:00:00.000Z',
  started_at: '2026-11-27T10:05:00.000Z',
};

/** the running version is visible in every state: signed out, forced password change, signed in */
describe('version on every screen', () => {
  it('signed out: the sign-in page shows it', async () => {
    stampBuild();
    stubFetch(baseRoutes());
    renderApp('/login', null);
    await screen.findByLabelText('Username');
    expect(screen.getByTestId('app-version')).toHaveTextContent(
      'Z Trader v1.1.0 · abc1234',
    );
  });

  it('forced password change: the password page shows it', async () => {
    stampBuild();
    stubFetch(baseRoutes());
    const { queryClient } = renderApp('/change-password', 'operator');
    queryClient.setQueryData(
      ['auth', 'me'],
      session('operator', { mustChangePassword: true }),
    );
    expect(await screen.findByTestId('app-version')).toHaveTextContent(
      'Z Trader v1.1.0 · abc1234',
    );
  });

  it('signed in: the top bar shows the build the server reports, the status bar no longer does', async () => {
    stampBuild();
    stubFetch({
      ...baseRoutes(),
      'GET /api/dashboard/status': status({ app: SERVER }),
    });
    renderApp('/', 'viewer');
    const bar = await screen.findByRole('banner');
    await waitFor(() => {
      expect(within(bar).getByTestId('app-version')).toHaveTextContent(
        'v1.1.0 · abc1234',
      );
    });
    // the bottom bar clipped it once four markets were listed: it is not kept there
    expect(
      within(screen.getByRole('contentinfo')).queryByTestId('app-version'),
    ).toBeNull();
  });

  it('signed in: the user menu and the account page show it', async () => {
    stampBuild();
    stubFetch({
      ...baseRoutes(),
      'GET /api/dashboard/status': status({ app: SERVER }),
      'GET /api/auth/sessions': [],
    });
    renderApp('/account', 'operator');
    const about = await screen.findByLabelText('About this build');
    await waitFor(() => {
      expect(about).toHaveTextContent('v1.1.0 · abc1234');
    });
    expect(about).toHaveTextContent('Server started');
    const user = userEvent.setup();
    await user.click(screen.getByRole('button', { name: 'User menu' }));
    const menu = await screen.findByRole('menu');
    expect(within(menu).getByTestId('app-version')).toHaveTextContent(
      'Z Trader v1.1.0 · abc1234',
    );
  });

  it('a tab older than the server is told to reload', async () => {
    stampBuild('1.0.0', '0000000');
    stubFetch({
      ...baseRoutes(),
      'GET /api/dashboard/status': status({ app: SERVER }),
    });
    renderApp('/', 'viewer');
    const bar = await screen.findByRole('banner');
    await waitFor(() => {
      expect(within(bar).getByTestId('app-version')).toHaveTextContent(
        'v1.1.0 · abc1234 · reload',
      );
    });
  });

  it('an unknown page shows it too', async () => {
    stampBuild();
    stubFetch(baseRoutes());
    renderApp('/no-such-page', 'viewer');
    expect(await screen.findByText('Page not found')).toBeInTheDocument();
    expect(
      screen
        .getAllByTestId('app-version')
        .some((el) => el.textContent.includes('v1.1.0 · abc1234')),
    ).toBe(true);
  });
});
