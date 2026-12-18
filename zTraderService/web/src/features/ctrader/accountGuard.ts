/**
 * What the account form can check by itself before anything is sent, with the same words and the
 * same steps the server answers with (src/ctrader/account-guidance.ts). Most mistakes then never
 * leave the page. The server checks again, and it alone knows the rest (tokens saved elsewhere,
 * the server's own tokens, the account in use).
 */
export interface Guidance {
  /** what is wrong, in one sentence */
  message: string;
  /** what to do about it, in order */
  steps: string[];
}

export interface AccountFormInput {
  /** true = a saved account is being changed; false = a new one */
  editing: boolean;
  label: string;
  /** the label the account has now (editing only) */
  labelBefore?: string;
  accountId: string;
  accessToken: string;
  refreshToken: string;
  /** the application chosen in the form, and the one the account has now (null = a new account) */
  application: 'server' | 'own';
  applicationBefore: 'server' | 'own' | null;
  clientId: string;
  clientSecret: string;
  /** whether the server has an application of its own (APP_ID / APP_SECRET) */
  serverApplicationAvailable: boolean;
}

const NAME_STEP =
  'Clear the Label field and type a name for the account, for example "Real account".';

/** the first thing wrong with the form, or null when it can be sent */
export function guardAccountForm(f: AccountFormInput): Guidance | null {
  const label = f.label.trim();
  const access = f.accessToken.trim();
  const refresh = f.refreshToken.trim();
  const id = f.clientId.trim();
  const secret = f.clientSecret.trim();
  if (!label)
    return {
      message: 'Enter a label',
      steps: [
        'Type a name for the account in the Label field, for example "Real account".',
      ],
    };
  if (!f.editing && !/^[1-9]\d{0,15}$/.test(f.accountId.trim()))
    return {
      message: 'Enter the account id: digits only',
      steps: [
        'Open the account in cTrader: its id is the number cTrader Open API lists as ctidTraderAccountId, not the login number.',
        'Type that number in the Account id field.',
      ],
    };
  if (refresh && !access)
    return {
      message: 'A refresh token needs its access token',
      steps: [
        'Enter the access token in the Access token field as well: the two were issued together.',
        'Or clear the Refresh token field, to save the account without tokens of its own.',
      ],
    };
  if (access && refresh && access === refresh)
    return {
      message:
        'The access token and the refresh token are two different values',
      steps: [
        'Look at the two values cTrader gave you: "accessToken" and "refreshToken" differ.',
        'Paste the access token into Access token and the refresh token into Refresh token.',
      ],
    };
  if (
    (access && label.includes(access)) ||
    (refresh && label.includes(refresh))
  )
    return {
      message: 'The label must not contain a token',
      steps: [
        NAME_STEP,
        'Paste the tokens into the Access token and Refresh token fields only.',
      ],
    };
  if (f.application === 'own') {
    // a new application, or another client id: its id and its secret, with the tokens it issued
    const entering = f.applicationBefore !== 'own' || !!id;
    if (entering && (!id || !secret))
      return {
        message: 'Its own application needs a client id and a client secret',
        steps: [
          'Under "cTrader Open API application" keep "Enter my own" and fill in both Client id and Client secret.',
          'Or choose "From the server\'s environment" and leave both empty.',
        ],
      };
    if (id && secret && id === secret)
      return {
        message: 'The client id and the client secret are two different values',
        steps: [
          'Open the application at cTrader Open API: it shows a Client ID and a separate Secret.',
          'Paste the Client ID into Client id and the Secret into Client secret.',
        ],
      };
    if (secret && label.includes(secret))
      return {
        message: 'The label must not contain the client secret',
        steps: [
          NAME_STEP,
          'Paste the client secret into the Client secret field only.',
        ],
      };
    if (entering && !access)
      return {
        message:
          "An account with its own application needs its own tokens: the server's tokens were issued to the server's application and do not sign in under another",
        steps: [
          'Create an access token and a refresh token for this account under its own application (cTrader Open API: the application, its tokens).',
          'Enter them in the Access token and Refresh token fields, together with the Client id and Client secret.',
          "Or choose \"From the server's environment\" to sign in under the server's application with the server's tokens.",
        ],
      };
  } else if (
    !f.serverApplicationAvailable &&
    f.applicationBefore !== 'server'
  ) {
    return {
      message:
        "The server has no application of its own (APP_ID / APP_SECRET are not set): enter the account's own application",
      steps: [
        'Under "cTrader Open API application" choose "Enter my own".',
        'Enter the Client id and Client secret of the application, and the access token and refresh token it issued.',
        'Or give the server an application: set APP_ID and APP_SECRET in the environment of the service (Coolify: the service, Environment variables), restart it, then choose "From the server\'s environment".',
      ],
    };
  }
  if (
    f.editing &&
    label === f.labelBefore &&
    !access &&
    !refresh &&
    !id &&
    !secret &&
    f.application === f.applicationBefore
  )
    return {
      message: 'Nothing to change',
      steps: [
        'Change the label, enter new tokens, or choose another application; then press "Save changes".',
        'Or press Cancel to leave the account as it is.',
      ],
    };
  return null;
}

/** what a refusal of the server carries: its message and, when it has them, its steps */
export function guidanceOf(body: unknown, fallback: string): Guidance {
  const b = (body ?? {}) as { message?: unknown; steps?: unknown };
  const message =
    typeof b.message === 'string'
      ? b.message
      : Array.isArray(b.message)
        ? b.message.filter((m) => typeof m === 'string').join(', ')
        : fallback;
  const steps = Array.isArray(b.steps)
    ? b.steps.filter((s): s is string => typeof s === 'string')
    : [];
  return { message: message || fallback, steps };
}
