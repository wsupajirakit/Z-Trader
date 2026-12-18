import { HttpException } from '@nestjs/common';

/**
 * What to do, step by step, for everything the cTrader accounts can refuse or leave half done.
 *
 * A refusal used to say what was wrong and stop there. Each one now carries the steps that lead to
 * what the owner wanted, in the order to take them, naming the tabs and buttons as they are on the
 * pages (Settings, cTrader account: "Add account", "Use this account", "Change", "Remove"; Bot
 * page: Start, Stop; Trades: Open positions). The same goes for what remains to be done after a
 * change that worked, and for a start-up at which the service does not sign in.
 *
 * Every text lives here, so the API, the start-up log and the panel say the same thing. A step
 * never holds a token, a client secret or a whole client id: they are built from labels and counts.
 * The page numbers the steps; they carry no numbers of their own.
 */
export interface Guidance {
    /** what is wrong, in one sentence */
    message: string;
    /** what to do about it, in order */
    steps: string[];
}

const PANEL = 'Settings, cTrader account';
export const RESTART_STEP =
    'Restart the service (Coolify: open the service and press Restart; on your own computer: stop it and start it again).';
const START_STEP = 'Bot page: press Start. The loop stays off until you do.';
const q = (label: string) => `"${label}"`;

/** an HTTP refusal that carries its steps: `{ statusCode, error, message, steps, ...extra }` */
export function refusal(
    status: 400 | 404 | 409 | 429,
    g: Guidance,
    extra: Record<string, unknown> = {},
): HttpException {
    const error =
        status === 400
            ? 'Bad Request'
            : status === 404
              ? 'Not Found'
              : status === 429
                ? 'Too Many Requests'
                : 'Conflict';
    return new HttpException({ statusCode: status, error, message: g.message, steps: g.steps, ...extra }, status);
}

/** "what to do" as one line for a log: "1. ... 2. ..." */
export function stepsLine(steps: readonly string[]): string {
    return steps.map((s, i) => `${i + 1}. ${s}`).join(' ');
}

// ---------------- the form (saving and changing an account) ----------------

export const guide = {
    notFound: (): Guidance => ({
        message: 'No such saved account',
        steps: [
            `${PANEL}: reload the page. The account may have been removed in the meantime.`,
            'If it is gone and you need it: press "Add account" and save it again.',
        ],
    }),

    refreshNeedsAccess: (): Guidance => ({
        message: 'A refresh token needs its access token',
        steps: [
            'Enter the access token in the Access token field as well: the two were issued together.',
            'Or clear the Refresh token field, to save the account without tokens of its own.',
        ],
    }),

    labelHoldsToken: (): Guidance => ({
        message: 'The label must not contain a token',
        steps: [
            'Clear the Label field and type a name for the account, for example "Real account".',
            'Paste the tokens into the Access token and Refresh token fields only.',
        ],
    }),

    labelHoldsClientSecret: (): Guidance => ({
        message: 'The label must not contain the client secret',
        steps: [
            'Clear the Label field and type a name for the account, for example "Real account".',
            'Paste the client secret into the Client secret field only.',
        ],
    }),

    tokensAreTheSame: (): Guidance => ({
        message: 'The access token and the refresh token are two different values',
        steps: [
            'Look at the two values cTrader gave you: "accessToken" and "refreshToken" differ.',
            'Paste the access token into Access token and the refresh token into Refresh token.',
        ],
    }),

    applicationNeedsBoth: (): Guidance => ({
        message: 'Its own application needs a client id and a client secret',
        steps: [
            'Under "cTrader Open API application" keep "Enter my own" and fill in both Client id and Client secret.',
            'Or choose "From the server\'s environment" and leave both empty.',
        ],
    }),

    applicationValuesAreTheSame: (): Guidance => ({
        message: 'The client id and the client secret are two different values',
        steps: [
            'Open the application at cTrader Open API: it shows a Client ID and a separate Secret.',
            'Paste the Client ID into Client id and the Secret into Client secret.',
        ],
    }),

    isTheServersApplication: (): Guidance => ({
        message:
            "This is the client id of the server's own application: choose the server's application instead of entering it again",
        steps: [
            'Under "cTrader Open API application" choose "From the server\'s environment".',
            'Leave Client id and Client secret empty and save.',
        ],
    }),

    serverHasNoApplication: (): Guidance => ({
        message:
            "The server has no application of its own (APP_ID / APP_SECRET are not set): enter the account's own application",
        steps: [
            'Under "cTrader Open API application" choose "Enter my own".',
            'Enter the Client id and Client secret of the application, and the access token and refresh token it issued.',
            'Or give the server an application: set APP_ID and APP_SECRET in the environment of the service (Coolify: the service, Environment variables), restart it, then choose "From the server\'s environment".',
        ],
    }),

    ownApplicationNeedsOwnTokens: (): Guidance => ({
        message:
            "An account with its own application needs its own tokens: the server's tokens were issued to the server's " +
            'application and do not sign in under another',
        steps: [
            'Create an access token and a refresh token for this account under its own application (cTrader Open API: the application, its tokens).',
            'Enter them in the Access token and Refresh token fields, together with the Client id and Client secret.',
            "Or choose \"From the server's environment\" to sign in under the server's application with the server's tokens.",
        ],
    }),

    serverTokensLeaveEmpty: (): Guidance => ({
        message:
            "These are the server's own tokens. Leave both token fields empty: the account then signs in " +
            "with the server's tokens, which stay in one place and renew themselves once",
        steps: [
            'Clear the Access token and Refresh token fields.',
            'Save: the account then signs in with the server\'s tokens (the list says "the server\'s tokens").',
        ],
    }),

    serverTokensUnderOwnApplication: (): Guidance => ({
        message:
            "These are the server's own tokens, issued to the server's application: an account with its " +
            'own application needs the tokens issued to that application',
        steps: [
            "Create an access token and a refresh token under the account's own application (cTrader Open API: that application, its tokens).",
            'Enter those two in the Access token and Refresh token fields.',
            'Or choose "From the server\'s environment" and clear the token fields, to use the server\'s application and tokens.',
        ],
    }),

    tokensSavedElsewhere: (other: string, anotherApplication: boolean): Guidance => ({
        message:
            `These tokens are saved with ${q(other)} already` +
            (anotherApplication ? ', under another application' : '') +
            '. One set of tokens belongs to one application and can be kept with one account only: a ' +
            'renewal replaces them, and the other copy would stop working',
        steps: [
            `${PANEL}: the same tokens are on the row ${q(other)}.`,
            'Create another pair of tokens for this account (cTrader Open API: the application, its tokens) and enter that pair here.',
            `Or, if this account replaces ${q(other)}: press "Remove" on ${q(other)} first, then save this one.`,
        ],
    }),

    accountSavedAlready: (mode: string): Guidance => ({
        message: `A ${mode} account with this account id is saved already`,
        steps: [
            `${PANEL}: find the ${mode} account with this account id in the list.`,
            'Press "Change" on it to give it another label, tokens or application, instead of adding it again.',
        ],
    }),

    serverApplicationHasNoFields: (): Guidance => ({
        message: "The server's application has no client id or secret to enter here",
        steps: [
            'To give the account its own application: choose "Enter my own", then enter Client id and Client secret.',
            'To keep the server\'s application: choose "From the server\'s environment" and leave both empty.',
        ],
    }),

    eitherServerTokensOrOwn: (): Guidance => ({
        message: "Either the server's tokens or tokens of its own, not both",
        steps: [
            "To use the server's tokens: leave the Access token and Refresh token fields empty.",
            'To give it tokens of its own: enter both fields.',
        ],
    }),

    newApplicationNeedsItsTokens: (label: string): Guidance => ({
        message:
            'Tokens are issued to one application: enter the access token and the refresh token that were ' +
            'issued to this application together with it',
        steps: [
            `${PANEL}: press "Change" on ${q(label)}.`,
            'Choose "Enter my own" and enter the Client id and the Client secret.',
            'In the same form, enter the access token and the refresh token that this application issued.',
            'Press "Save changes".',
        ],
    }),

    backToServerNeedsTokens: (label: string): Guidance => ({
        message:
            "Tokens are issued to one application: enter tokens issued to the server's application, or " +
            "choose the server's tokens",
        steps: [
            `${PANEL}: press "Change" on ${q(label)}.`,
            'Choose "From the server\'s environment".',
            "Leave both token fields empty to sign in with the server's tokens, or enter an access token and a refresh token that the server's application issued.",
            'Press "Save changes".',
        ],
    }),

    nothingToChange: (): Guidance => ({
        message: 'Nothing to change',
        steps: [
            'Change the label, enter new tokens, or choose another application; then press "Save changes".',
            'Or press Cancel to leave the account as it is.',
        ],
    }),

    /** the account the service started with: its application, or the kind of its tokens, would change */
    fixedWhileRunning: (label: string, what: 'application' | 'tokens', now?: string): Guidance => ({
        message:
            what === 'application'
                ? `${q(label)} is the account this service started with, and its application is fixed until the ` +
                  'service stops. Select another account, restart the service, then change its application'
                : `${q(label)} is the account in use and signs in with ${now}: ` +
                  'select another account and restart before changing that',
        steps: [
            `${PANEL}: press "Use this account" on another account (or on "Server environment"). If it is refused, do what that refusal says first.`,
            RESTART_STEP,
            `${PANEL}: press "Change" on ${q(label)} and enter the ${what === 'application' ? 'application and the tokens it issued' : 'change'}. Press "Save changes".`,
            `Press "Use this account" on ${q(label)}.`,
            RESTART_STEP,
            START_STEP,
        ],
    }),

    // ---------------- selecting ----------------

    unreadable: (label: string, withApplication: boolean): Guidance => ({
        message: withApplication
            ? `The application or the tokens saved with ${q(label)} can no longer be read (API_KEY was ` +
              'changed after they were saved): enter them again first'
            : `The tokens saved with ${q(label)} can no longer be read (API_KEY was changed after they were ` +
              'saved): enter its tokens again first',
        steps: [
            `${PANEL}: press "Change" on ${q(label)}.`,
            withApplication
                ? 'Choose "Enter my own" and enter the Client id and Client secret again, and the access token and refresh token.'
                : 'Enter its access token and refresh token again.',
            'Press "Save changes".',
            `Press "Use this account" on ${q(label)}.`,
        ],
    }),

    liveNeedsTheWord: (label: string, word: string): Guidance => ({
        message: `${q(label)} is a LIVE account (real money): type ${word} to confirm`,
        steps: [
            `${PANEL}: press "Use this account" on ${q(label)}.`,
            `In the dialog, type the word ${word} in capitals.`,
            'Press "Use this account" in the dialog.',
        ],
    }),

    loopRuns: (label: string): Guidance => ({
        message: 'Stop the loop first: the account cannot be changed while the loop runs',
        steps: [
            'Bot page: press Stop and confirm. Wait until the page says the loop is off.',
            'Trades, Open positions: check that the account in use has no waiting order and no position of the bot (cancel, close, or wait for them).',
            `${PANEL}: press "Use this account" on ${q(label)} again.`,
            RESTART_STEP,
            START_STEP,
        ],
    }),

    actorLoopRuns: (label: string): Guidance => ({
        message:
            "Stop the Actor's strategy loop first: it places its orders through this service, on whichever " +
            'account is signed in',
        steps: [
            'Strategy page: press Stop on the strategy loop of the Actor.',
            `${PANEL}: press "Use this account" on ${q(label)} again.`,
            RESTART_STEP,
            'Start the strategy loop again only when it is meant to trade on the new account.',
        ],
    }),

    accountNotFlat: (label: string, what: string): Guidance => ({
        message:
            `The account in use still has ${what}. Close and cancel them first: once the ` +
            'service signs out, nothing manages them',
        steps: [
            'Trades, Open positions: the open positions (RUNNING) and the waiting orders (WAITING) of the account in use are listed there.',
            'Waiting orders: with the loop off the bot cancels its own after about five minutes; cancel any other in the cTrader app.',
            'Positions the bot opened: close them in the cTrader app, or wait until they have closed at their stop or target.',
            `When the list is empty: ${PANEL}, press "Use this account" on ${q(label)} again.`,
        ],
    }),

    notChecked: (unchecked: readonly string[]): Guidance => ({
        message: `Not checked: ${unchecked.join('; ')}. Confirm to change the account all the same.`,
        steps: [
            'Read what could not be checked.',
            'If the account in use may still have a waiting order or a position of the bot: open it in the cTrader app and cancel or close them first.',
            'Then press "Change the account anyway".',
        ],
    }),

    // ---------------- removing ----------------

    removeSelected: (label: string): Guidance => ({
        message: `${q(label)} is the selected account: select another account first`,
        steps: [
            `${PANEL}: press "Use this account" on another account (or on "Server environment").`,
            RESTART_STEP,
            `${PANEL}: press "Remove" on ${q(label)}.`,
        ],
    }),

    removeRunning: (label: string): Guidance => ({
        message: `${q(label)} is the account this service started with: restart the service before removing it`,
        steps: [RESTART_STEP, `${PANEL}: press "Remove" on ${q(label)}.`],
    }),
};

// ---------------- what remains after a change that worked ----------------

export const next = {
    /** another account was selected: the service is signed out until it is restarted */
    afterSwitch: (label: string, mode: string): string[] => [
        RESTART_STEP,
        `${PANEL}: check that ${q(label)} (${mode}) says "in use".`,
        'Settings, Risk limits: check the risk settings against the balance of this account. They are the same for every account.',
        START_STEP,
    ],
    /** the account the service started with was selected again: it signs in by itself */
    afterSwitchBack: (): string[] => [
        'Bot page: press Start when the loop is to run again. It stays off until you do.',
    ],
    afterAdd: (label: string, live: boolean): string[] => [
        `${PANEL}: press "Use this account" on ${q(label)}${live ? ' and type LIVE to confirm' : ''}.`,
        RESTART_STEP,
        START_STEP,
    ],
    /** an account that is neither selected nor running was changed */
    nothingMore: (): string[] => [],
    /** the selected account (not the one that runs) was changed: it is read at the restart that is due anyway */
    afterChangeOfSelected: (): string[] => [RESTART_STEP, START_STEP],
    /** new tokens for the account that runs: in force at once */
    afterTokensOfRunning: (): string[] => [],
};

// ---------------- a start-up at which the service does not sign in ----------------

export const blockedGuide = {
    recordGone: (): Guidance => ({
        message:
            'the cTrader account selected in the app no longer exists. Select an account under ' +
            'Settings, cTrader account, then restart the service',
        steps: [
            `${PANEL}: press "Use this account" on an account in the list (or on "Server environment").`,
            RESTART_STEP,
            START_STEP,
        ],
    }),
    applicationWithoutTokens: (label: string): Guidance => ({
        message:
            `the cTrader account ${q(label)} has its own application but no tokens of its own, and the ` +
            "server's tokens belong to the server's application. Enter its tokens under Settings, " +
            'cTrader account, or select another account, then restart the service',
        steps: [
            `${PANEL}: press "Change" on ${q(label)}.`,
            'Enter the access token and the refresh token that its application issued. Press "Save changes".',
            RESTART_STEP,
            START_STEP,
        ],
    }),
    applicationUnreadable: (label: string): Guidance => ({
        message:
            `the application saved with the cTrader account ${q(label)} cannot be read (API_KEY was ` +
            'changed after it was saved, or the record is damaged). Enter its application and tokens ' +
            'again under Settings, cTrader account, or select another account, then restart the service',
        steps: [
            `${PANEL}: press "Change" on ${q(label)}.`,
            'Choose "Enter my own", enter the Client id and Client secret again, and the access token and refresh token. Press "Save changes".',
            RESTART_STEP,
            START_STEP,
        ],
    }),
    tokensUnreadable: (label: string): Guidance => ({
        message:
            `the tokens saved with the cTrader account ${q(label)} cannot be read (API_KEY was ` +
            'changed after they were saved, or the record is damaged). Enter its tokens again under ' +
            'Settings, cTrader account, or select another account, then restart the service',
        steps: [
            `${PANEL}: press "Change" on ${q(label)}.`,
            'Enter its access token and refresh token again. Press "Save changes".',
            RESTART_STEP,
            START_STEP,
        ],
    }),
    databaseUnread: (): Guidance => ({
        message:
            'the cTrader account selected in the app could not be read from the database. ' +
            'Restart the service once the database answers',
        steps: [
            'Check that the database (MongoDB) is running and that the service can reach it (Coolify: the database service; the System log of this service names the error).',
            RESTART_STEP,
            `${PANEL}: check which account says "in use".`,
        ],
    }),
};

// ---------------- "Test connection" ----------------

export interface ProbeContext {
    label: string;
    mode: string;
    /** true = the account of the environment */
    environment: boolean;
    /** true = its own Open API application; false = the server's (APP_ID / APP_SECRET) */
    ownApplication: boolean;
    /** true = its own tokens; false = the server's */
    ownTokens: boolean;
    /** how many accounts the token grants, when that was read */
    granted?: number;
    /** the broker's own words about its error, when it gave any */
    description?: string | null;
}

/** an error of the broker (or of the test itself) in words; unknown codes are named as they came */
const PROBE_WORDS: Record<string, string> = {
    CH_CLIENT_AUTH_FAILURE:
        'cTrader did not accept the application: the client id or the client secret is wrong, or the application is not active',
    CH_OA_CLIENT_NOT_FOUND: 'cTrader does not know this client id',
    CH_CLIENT_NOT_AUTHENTICATED: 'cTrader did not accept the application',
    CH_ACCESS_TOKEN_INVALID: 'the access token is expired or was revoked: renew it',
    OA_AUTH_TOKEN_EXPIRED: 'the access token is expired: renew it',
    CH_CTID_TRADER_ACCOUNT_NOT_FOUND: 'cTrader has no trading account with this account id here',
    ACCOUNT_NOT_AUTHORIZED: 'cTrader did not sign in to the account',
    CH_SERVER_NOT_REACHABLE: "the broker's trading service does not answer right now",
    REQUEST_FREQUENCY_EXCEEDED: 'cTrader was asked too often: wait a minute',
    BLOCKED_PAYLOAD_TYPE: 'cTrader was asked too often: wait a minute',
};

const applicationSteps = (c: ProbeContext): string[] =>
    c.ownApplication
        ? [
              'cTrader Open API: open the application and compare its Client ID and Secret; check that the application is active.',
              `${PANEL}: press "Change" on ${q(c.label)}, choose "Enter my own" and enter the Client id and Client secret again. Press "Save changes".`,
              'Press "Test connection" again.',
          ]
        : [
              'cTrader Open API: open the application and compare its Client ID and Secret with APP_ID and APP_SECRET of the service; check that the application is active.',
              'Correct APP_ID / APP_SECRET in the environment of the service (Coolify: the service, Environment variables).',
              RESTART_STEP,
              'Press "Test connection" again.',
          ];

const tokenSteps = (c: ProbeContext): string[] =>
    c.ownTokens
        ? [
              'This test never renews a token: a renewal replaces the saved pair.',
              'If this is the account in use, the service renews its token by itself at its next sign-in. If it keeps failing, the refresh token is dead as well.',
              'Then create a new access token and refresh token (cTrader Open API: the application, its tokens).',
              `${PANEL}: press "Change" on ${q(c.label)}, enter both tokens, press "Save changes".`,
              'Press "Test connection" again.',
          ]
        : [
              'This test never renews a token: a renewal replaces the saved pair.',
              "These are the server's tokens. The service renews them by itself when a sign-in is rejected; the System log says when it could not.",
              'If the renewal keeps failing: create a new pair (cTrader Open API: the application, its tokens), set ACCESS_TOKEN and REFRESH_TOKEN in the environment of the service, and restart it.',
              'Press "Test connection" again.',
          ];

/** what a failed test says, and what to do about it */
export function probeGuide(code: string, c: ProbeContext): Guidance {
    const mode = c.mode === 'LIVE' ? 'LIVE' : 'DEMO';
    const other = mode === 'LIVE' ? 'DEMO' : 'LIVE';
    switch (code) {
        case 'NO_ACCOUNT_ID':
            return {
                message: 'no account id is set for this account',
                steps: [
                    `Set ${mode === 'LIVE' ? 'LIVE_ACCOUNT_ID' : 'DEMO_ACCOUNT_ID'} in the environment of the service (Coolify: the service, Environment variables).`,
                    RESTART_STEP,
                    'Press "Test connection" again.',
                ],
            };
        case 'NO_APPLICATION':
            return {
                message: c.ownApplication
                    ? 'the application saved with this account cannot be read'
                    : 'the server has no application of its own (APP_ID / APP_SECRET are not set)',
                steps: applicationSteps(c),
            };
        case 'NO_TOKEN':
            return {
                message: c.ownTokens
                    ? 'the tokens saved with this account cannot be read, or there is none'
                    : 'the server has no access token (ACCESS_TOKEN is not set)',
                steps: c.ownTokens
                    ? [
                          `${PANEL}: press "Change" on ${q(c.label)} and enter its access token and refresh token. Press "Save changes".`,
                          'Press "Test connection" again.',
                      ]
                    : [
                          'Set ACCESS_TOKEN and REFRESH_TOKEN in the environment of the service (Coolify: the service, Environment variables).',
                          RESTART_STEP,
                          'Press "Test connection" again.',
                      ],
            };
        case 'HOST_NOT_ALLOWED':
            return {
                message: `the test may only connect to the cTrader endpoint of a ${mode} account`,
                steps: [
                    'Nothing was sent. On a server this does not happen: the endpoint is chosen by the mode of the account.',
                    'In a test run, point CTRADER_HOST at a local stub.',
                ],
            };
        case 'CONNECT_FAILED':
        case 'CLOSED':
            return {
                message:
                    code === 'CLOSED'
                        ? 'cTrader closed the connection before it answered'
                        : `the cTrader endpoint for ${mode} accounts could not be reached`,
                steps: [
                    'Check that the server has internet access and may open outgoing connections to cTrader (port 5035).',
                    'Wait a minute and press "Test connection" again: cTrader is closed for maintenance now and then.',
                ],
            };
        case 'TIMEOUT':
            return {
                message: 'cTrader did not answer in time',
                steps: [
                    'Wait a minute and press "Test connection" again.',
                    'If it keeps happening: check the connection of the server to cTrader, and the status page of the broker.',
                ],
            };
        case 'CH_CLIENT_AUTH_FAILURE':
        case 'CH_OA_CLIENT_NOT_FOUND':
        case 'CH_CLIENT_NOT_AUTHENTICATED':
            return { message: PROBE_WORDS[code], steps: applicationSteps(c) };
        case 'CH_ACCESS_TOKEN_INVALID':
        case 'OA_AUTH_TOKEN_EXPIRED':
            return { message: PROBE_WORDS[code], steps: tokenSteps(c) };
        case 'ACCOUNT_NOT_GRANTED':
            return {
                message:
                    `the access token does not grant this account: it grants ${c.granted ?? 0} ` +
                    `account${c.granted === 1 ? '' : 's'}, and this one is not among them`,
                steps: c.environment
                    ? [
                          `Check the account id: ${mode === 'LIVE' ? 'LIVE_ACCOUNT_ID' : 'DEMO_ACCOUNT_ID'} must be the cTrader id of the trading account (ctidTraderAccountId), not its login number.`,
                          'Or create the tokens again while signed in to the cTrader ID that owns the account, and tick this account when granting access.',
                          'Set the corrected value in the environment of the service and restart it, then press "Test connection" again.',
                      ]
                    : [
                          'Check the account id of the record: it must be the cTrader id of the trading account (ctidTraderAccountId), not its login number. A wrong id means: press "Remove" on it and "Add account" with the right one.',
                          c.ownTokens
                              ? `Or the tokens belong to another cTrader login: create them while signed in to the cTrader ID that owns the account, tick this account when granting access, then press "Change" on ${q(c.label)} and enter them.`
                              : `Or the server's tokens belong to another cTrader login than this account: press "Change" on ${q(c.label)} and enter tokens of its own.`,
                          'Press "Test connection" again.',
                      ],
            };
        case 'WRONG_MODE':
            return {
                message: `cTrader says this account is ${other}, but it is saved as ${mode}`,
                steps: c.environment
                    ? [
                          `Set CTRADER_ACCOUNT_MODE=${other} (and ${other === 'LIVE' ? 'LIVE_ACCOUNT_ID, with CTRADER_ALLOW_LIVE=true' : 'DEMO_ACCOUNT_ID'}) in the environment of the service, or put the id of a ${mode} account there.`,
                          RESTART_STEP,
                          'Press "Test connection" again.',
                      ]
                    : [
                          `The mode of a saved account cannot be changed: ${PANEL}, press "Remove" on ${q(c.label)}.`,
                          `Press "Add account" and save it again as ${other}.`,
                          'Press "Test connection" on the new one.',
                      ],
            };
        default:
            return {
                message: PROBE_WORDS[code] ?? `cTrader answered ${code}${c.description ? `: ${c.description}` : ''}`,
                steps: [
                    'Wait a minute and press "Test connection" again.',
                    'If it stays: copy this result and compare the code with the cTrader Open API documentation (error codes).',
                ],
            };
    }
}

export const probeRefusal = {
    busy: (label: string): Guidance => ({
        message: `A test of ${q(label)} is running already`,
        steps: ['Wait for its result (at most half a minute), then press "Test connection" again.'],
    }),
    tooOften: (label: string, waitSec: number): Guidance => ({
        message: `${q(label)} was tested six times in the last minute`,
        steps: [`Wait ${waitSec} seconds, then press "Test connection" again.`],
    }),
};
