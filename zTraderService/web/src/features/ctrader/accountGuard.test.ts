import { describe, expect, it } from 'vitest';
import {
  guardAccountForm,
  guidanceOf,
  type AccountFormInput,
} from './accountGuard';

const form = (over: Partial<AccountFormInput> = {}): AccountFormInput => ({
  editing: false,
  label: 'Second demo',
  accountId: '777',
  accessToken: '',
  refreshToken: '',
  application: 'server',
  applicationBefore: null,
  clientId: '',
  clientSecret: '',
  serverApplicationAvailable: true,
  ...over,
});
const ACCESS = 'made-up-access-token-1234';
const REFRESH = 'made-up-refresh-token-5678';
const APP = {
  application: 'own' as const,
  clientId: '20481_madeUpClientIdxyz9',
  clientSecret: 'made-up-client-secret-0001',
};

describe('what the account form checks before anything is sent', () => {
  it('lets through what can work', () => {
    expect(guardAccountForm(form())).toBeNull();
    expect(
      guardAccountForm(form({ accessToken: ACCESS, refreshToken: REFRESH })),
    ).toBeNull();
    expect(
      guardAccountForm(
        form({ ...APP, accessToken: ACCESS, refreshToken: REFRESH }),
      ),
    ).toBeNull();
    // a change of the label alone, and a new secret for the application it has
    expect(
      guardAccountForm(
        form({
          editing: true,
          label: 'Demo two',
          labelBefore: 'Second demo',
          applicationBefore: 'server',
        }),
      ),
    ).toBeNull();
    expect(
      guardAccountForm(
        form({
          editing: true,
          labelBefore: 'Second demo',
          application: 'own',
          applicationBefore: 'own',
          clientSecret: 'made-up-client-secret-0002',
        }),
      ),
    ).toBeNull();
  });

  const cases: [string, Partial<AccountFormInput>, RegExp, RegExp][] = [
    ['no label', { label: '  ' }, /^Enter a label$/, /Label field/],
    [
      'an account id that is not a number',
      { accountId: '12a' },
      /^Enter the account id/,
      /ctidTraderAccountId/,
    ],
    [
      'a refresh token without its access token',
      { refreshToken: REFRESH },
      /^A refresh token needs its access token$/,
      /^Enter the access token in the Access token field/,
    ],
    [
      'the same value in both token fields',
      { accessToken: ACCESS, refreshToken: ACCESS },
      /two different values$/,
      /^Look at the two values/,
    ],
    [
      'a token typed into the label',
      { label: `x ${ACCESS}`, accessToken: ACCESS },
      /^The label must not contain a token$/,
      /^Clear the Label field/,
    ],
    [
      'a client id without its secret',
      { ...APP, clientSecret: '', accessToken: ACCESS },
      /^Its own application needs a client id and a client secret$/,
      /keep "Enter my own" and fill in both/,
    ],
    [
      'a secret without its client id (a new application)',
      { ...APP, clientId: '', accessToken: ACCESS },
      /^Its own application needs a client id and a client secret$/,
      /fill in both/,
    ],
    [
      'the client id typed as the secret too',
      { ...APP, clientSecret: APP.clientId, accessToken: ACCESS },
      /^The client id and the client secret are two different values$/,
      /^Open the application at cTrader Open API/,
    ],
    [
      'the client secret typed into the label',
      { ...APP, label: `x ${APP.clientSecret}`, accessToken: ACCESS },
      /^The label must not contain the client secret$/,
      /^Clear the Label field/,
    ],
    [
      'its own application without its own tokens',
      { ...APP },
      /^An account with its own application needs its own tokens/,
      /^Create an access token and a refresh token for this account under its own application/,
    ],
    [
      'the server’s application on a server that has none',
      { serverApplicationAvailable: false },
      /^The server has no application of its own/,
      /choose "Enter my own"/,
    ],
    [
      'nothing changed',
      {
        editing: true,
        labelBefore: 'Second demo',
        applicationBefore: 'server',
      },
      /^Nothing to change$/,
      /^Change the label, enter new tokens/,
    ],
  ];
  for (const [what, over, message, firstStep] of cases) {
    it(`stops ${what}, with what to do`, () => {
      const g = guardAccountForm(form(over));
      expect(g).not.toBeNull();
      expect(g!.message).toMatch(message);
      expect(g!.steps.length).toBeGreaterThan(0);
      expect(g!.steps[0]).toMatch(firstStep);
      // the steps never repeat what was typed into a secret field
      for (const secret of [ACCESS, REFRESH, APP.clientSecret])
        expect(JSON.stringify(g)).not.toContain(secret);
    });
  }

  it('reads a refusal of the server: its message and its steps, or the message alone from an older server', () => {
    expect(
      guidanceOf({ message: 'Stop the loop first', steps: ['A.', 'B.'] }, 'x'),
    ).toEqual({ message: 'Stop the loop first', steps: ['A.', 'B.'] });
    expect(guidanceOf({ message: ['a must be b', 'c'] }, 'x')).toEqual({
      message: 'a must be b, c',
      steps: [],
    });
    expect(guidanceOf('gateway timeout', 'HTTP 504')).toEqual({
      message: 'HTTP 504',
      steps: [],
    });
  });
});
