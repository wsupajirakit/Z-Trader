/**
 * Settings, cTrader account (/api/ctrader-accounts, session + CSRF): accounts saved in the app and
 * the choice of the one the service signs in with.
 *
 *  - reading needs operator and never carries a token; every change needs admin and is audited
 *  - tokens are stored sealed; no token is in an answer, the audit log, the activity feed or a log line
 *  - one account is selected at a time; a change is refused while the loop runs, while the Actor's
 *    loop runs, and while the account in use has a waiting order or a position of the bot; what
 *    cannot be checked has to be accepted; a LIVE account needs the word LIVE
 *  - a change signs the service out until it is restarted, and the loop stays off until it is started
 *
 * No broker: cTrader points at a closed local port (never signed in); the few broker reads a change
 * makes are stubbed per test. The start-up with a saved account is in ctrader-accounts-boot.
 */
import { after, afterEach, before, beforeEach, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync, rmSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, join, resolve } from 'node:path';
import { getConnectionToken } from '@nestjs/mongoose';
import { Types } from 'mongoose';
import request from 'supertest';
import { ADMIN, API_KEY, startApp, type TestApp } from './helpers/app.mts';

const require = createRequire(import.meta.url);
const DIST = resolve(import.meta.dirname, '../../dist');
const { deriveAccountKey, sealSecret } = require(join(DIST, 'ctrader/account-secrets.js'));

// made-up values
const ENV_TOKENS = { access: 'env-access-token-AAAA1111', refresh: 'env-refresh-token-BBBB2222' };
const T1 = { access: 'first-access-token-CCCC3333', refresh: 'first-refresh-token-DDDD4444' };
const T2 = { access: 'second-access-token-EEEE5555', refresh: 'second-refresh-token-FFFF6666' };
const T3 = { access: 'third-access-token-GGGG7777', refresh: 'third-refresh-token-HHHH8888' };
const SERVER_APP = { clientId: '10001_serverAppClientId0077', clientSecret: 'server-app-secret-IIII9999' };
const EVERY_TOKEN = [...Object.values(ENV_TOKENS), ...Object.values(T1), ...Object.values(T2), ...Object.values(T3)];

let t: TestApp;
before(async () => {
    t = await startApp({
        ACCESS_TOKEN: ENV_TOKENS.access,
        REFRESH_TOKEN: ENV_TOKENS.refresh,
        DEMO_ACCOUNT_ID: '111',
        // the server's own Open API application
        APP_ID: SERVER_APP.clientId,
        APP_SECRET: SERVER_APP.clientSecret,
    });
    captureLogs();
});
after(async () => {
    await t.close();
});

type Agent = ReturnType<typeof request.agent>;
type Session = { agent: Agent; csrf: string };
async function login(username: string, password: string): Promise<Session> {
    const agent = request.agent(t.server);
    const res = await agent.post('/api/auth/login').send({ username, password }).expect(200);
    return { agent, csrf: res.body.csrfToken as string };
}
const admin = () => login(ADMIN.username, ADMIN.password);
const PASSWORD = 'Role-Pass-13579';
async function as(role: 'viewer' | 'operator' | 'demo'): Promise<Session> {
    return login(`${role}1`, PASSWORD);
}
async function createUsers() {
    const users = t.get<any>('users/users.service.js#UsersService');
    for (const role of ['viewer', 'operator', 'demo']) {
        await users.create({ username: `${role}1`, name: role, role, password: PASSWORD, mustChangePassword: false });
    }
}

const ctrader = () => t.get<Record<string, any>>('ctrader/ctrader.service.js#CtraderService');
const automate = () => t.get<any>('gold/gold-automate.service.js#GoldAutomateService');
const actor = () => t.get<Record<string, any>>('actor-bridge/actor-bridge.service.js#ActorBridgeService');
const accountsService = () => t.get<any>('ctrader-accounts/ctrader-accounts.service.js#CtraderAccountsService');
const audit = async () =>
    (await t.get<any>('audit/audit.service.js#AuditService').list(200)).items as Array<Record<string, any>>;
const activity = () =>
    (
        t.get<any>('gold/records/gold-activity.service.js#GoldActivityService').since(0, 400) as Array<{
            message: string;
        }>
    ).map((e) => e.message);
const loopStateFile = () => join(dirname(process.env.GOLD_SETTINGS_FILE!), 'loop-state.json');
const loopState = () => JSON.parse(readFileSync(loopStateFile(), 'utf8')) as Record<string, unknown>;

/** monkey-patches (own properties, getters included) restored after each test */
const restores: Array<() => void> = [];
function patch(obj: object, key: string, value: unknown) {
    const had = Object.getOwnPropertyDescriptor(obj, key);
    Object.defineProperty(obj, key, { value, configurable: true, writable: true });
    restores.push(() => {
        if (had) Object.defineProperty(obj, key, had);
        else delete (obj as Record<string, unknown>)[key];
    });
}
afterEach(() => {
    while (restores.length) restores.pop()!();
});

/** every log line of the classes that handle accounts, for the "no token in a log" checks */
const logged: string[] = [];
function captureLogs() {
    const sink = (m: unknown) => void logged.push(String(m));
    const logger = { log: sink, warn: sink, error: sink, debug: sink, verbose: sink };
    for (const svc of [
        accountsService(),
        ctrader(),
        t.get<any>('ctrader-accounts/ctrader-accounts.controller.js#CtraderAccountsController'),
        t.get<any>('ctrader/ctrader-identity.service.js#CtraderIdentityService'),
        t.get<any>('ctrader/ctrader-token.service.js#CtraderTokenService'),
    ]) {
        Object.defineProperty(svc, 'logger', { value: logger, configurable: true, writable: true });
    }
}

/** a database with the four users and nothing saved, a service that signs in again, a loop that was never touched */
async function fresh() {
    await t.resetData();
    await createUsers();
    ctrader().releaseSignIn();
    automate().runtimeEnabled = null;
    rmSync(loopStateFile(), { force: true });
}

const post = (s: Session, path: string, body: object) => s.agent.post(path).set('x-csrf-token', s.csrf).send(body);
const save = (s: Session, body: object) => post(s, '/api/ctrader-accounts', body);
const select = (s: Session, body: object) => post(s, '/api/ctrader-accounts/activate', body);
const list = async (s: Session) => (await s.agent.get('/api/ctrader-accounts').expect(200)).body;
const DEMO2 = { label: 'Second demo', mode: 'DEMO', accountId: 777, accessToken: T1.access, refreshToken: T1.refresh };
const REAL = { label: 'Real account', mode: 'LIVE', accountId: 888, accessToken: T2.access, refreshToken: T2.refresh };

describe('reading the accounts', () => {
    before(fresh);

    it('nothing saved: the account of the environment alone, selected and running, with its mode', async () => {
        const body = await list(await as('operator'));
        assert.deepEqual(body.environment, {
            label: 'Server environment',
            mode: 'DEMO',
            accountId: 111,
            selected: true,
            running: true,
        });
        assert.deepEqual(body.accounts, []);
        assert.equal(body.selected, 'environment');
        assert.equal(body.running, 'environment');
        assert.equal(body.restartRequired, false);
        assert.equal(body.signIn.held, null);
        assert.equal(body.signIn.source, 'environment');
    });

    it('needs operator: a viewer is refused, and nobody reads it signed out', async () => {
        await (await as('viewer')).agent.get('/api/ctrader-accounts').expect(403);
        await request(t.server).get('/api/ctrader-accounts').expect(401);
        // the machine key of the Actor does not open it either
        await request(t.server).get('/api/ctrader-accounts').set('x-api-key', API_KEY).expect(401);
    });

    it('the status says which account and mode the service signs in with', async () => {
        const s = (await (await as('viewer')).agent.get('/api/dashboard/status').expect(200)).body;
        assert.equal(s.accountMode, 'DEMO');
        assert.deepEqual(s.account, {
            source: 'environment',
            label: 'Server environment',
            mode: 'DEMO',
            accountId: 111,
            authorized: false,
            held: null,
            steps: [],
        });
    });
});

describe('saving an account', () => {
    beforeEach(fresh);

    it('needs admin; the tokens are stored sealed and no answer, audit row or log line carries them', async () => {
        await save(await as('operator'), DEMO2).expect(403);
        assert.equal(await t.collection('ctrader_accounts').countDocuments({}), 0);

        const a = await admin();
        const res = await save(a, DEMO2).expect(201);
        assert.equal(res.body.label, 'Second demo');
        assert.equal(res.body.mode, 'DEMO');
        assert.equal(res.body.accountId, 777);
        assert.equal(res.body.tokens, 'own');
        assert.deepEqual(res.body.accessToken, { set: true, last4: '3333' });
        assert.deepEqual(res.body.refreshToken, { set: true, last4: '4444' });
        assert.equal(res.body.readable, true);
        assert.equal(res.body.selected, false);
        assert.equal(res.body.createdBy, ADMIN.username);

        // at rest: sealed values, nothing of the plain text anywhere on the record
        const doc = (await t.collection('ctrader_accounts').findOne({ label: 'Second demo' }))!;
        assert.match(String(doc.accessTokenSealed), /^v1:/);
        assert.match(String(doc.refreshTokenSealed), /^v1:/);
        const stored = JSON.stringify(doc);
        for (const tok of EVERY_TOKEN) assert.ok(!stored.includes(tok), 'a token in plain text on the record');
        assert.ok(!stored.includes('first-access'));

        // what an operator reads
        const seen = JSON.stringify(await list(await as('operator')));
        for (const tok of EVERY_TOKEN) assert.ok(!seen.includes(tok));
        assert.ok(!seen.includes('Sealed') && !seen.includes('v1:'), 'not even the sealed form leaves the server');

        const rows = (await audit()).filter((r) => r.action === 'ctrader_account.create');
        assert.equal(rows.length, 1);
        assert.equal(rows[0].success, true);
        assert.equal(rows[0].target, 'Second demo');
        assert.deepEqual(rows[0].detail, {
            label: 'Second demo',
            mode: 'DEMO',
            accountId: 777,
            signsInWith: 'its own',
            application: 'of the server',
        });
        const trail = JSON.stringify(await audit());
        for (const tok of EVERY_TOKEN) assert.ok(!trail.includes(tok), 'a token in the audit log');
    });

    it("without tokens the account signs in with the server's tokens", async () => {
        const res = await save(await admin(), { label: 'Same login', mode: 'LIVE', accountId: 999 }).expect(201);
        assert.equal(res.body.tokens, 'server');
        assert.deepEqual(res.body.accessToken, { set: false, last4: null });
        assert.deepEqual(res.body.refreshToken, { set: false, last4: null });
        const doc = (await t.collection('ctrader_accounts').findOne({ label: 'Same login' }))!;
        assert.equal(doc.accessTokenSealed, null);
        assert.equal(doc.refreshTokenSealed, null);
    });

    it('refuses what cannot work, and never repeats a token in the refusal', async () => {
        const a = await admin();
        await save(a, DEMO2).expect(201);
        const bad = async (body: object, status: number, message: RegExp) => {
            const res = await save(a, body).expect(status);
            const text = JSON.stringify(res.body);
            assert.match(text, message);
            for (const tok of EVERY_TOKEN) assert.ok(!text.includes(tok), `a token in the refusal: ${text}`);
        };
        await bad({ ...DEMO2, mode: 'PAPER' }, 400, /mode/);
        await bad({ ...DEMO2, accountId: 0 }, 400, /accountId/);
        await bad({ ...DEMO2, accountId: '777' }, 400, /accountId/);
        await bad({ ...DEMO2, label: '' }, 400, /label/);
        await bad({ ...DEMO2, label: '<script>' }, 400, /label/);
        await bad({ ...DEMO2, accessToken: `${T1.access} with spaces` }, 400, /accessToken must be one run/);
        await bad({ ...DEMO2, accessToken: 'short' }, 400, /accessToken must be 16 to 512/);
        await bad(
            { label: 'Only refresh', mode: 'DEMO', accountId: 5, refreshToken: T1.refresh },
            400,
            /needs its access token/,
        );
        await bad({ ...DEMO2, refreshToken: T1.access }, 400, /two different values/);
        await bad(
            { ...DEMO2, accountId: 778, label: `x ${T3.access}`, accessToken: T3.access, refreshToken: T3.refresh },
            400,
            /must not contain a token/,
        );
        await bad({ ...DEMO2, appSecret: 'something' }, 400, /appSecret should not exist/);
        // the same broker account twice
        await bad({ ...DEMO2, label: 'Again', accessToken: T3.access, refreshToken: T3.refresh }, 409, /saved already/);
        // one token chain in two places: the server's own, or another account's
        await bad(
            { label: 'Env copy', mode: 'DEMO', accountId: 5, accessToken: ENV_TOKENS.access, refreshToken: T3.refresh },
            400,
            /server's own tokens. Leave both token fields empty/,
        );
        await bad(
            { label: 'Env copy', mode: 'DEMO', accountId: 5, accessToken: T3.access, refreshToken: ENV_TOKENS.refresh },
            400,
            /server's own tokens/,
        );
        await bad(
            { label: 'Chain copy', mode: 'DEMO', accountId: 6, accessToken: T3.access, refreshToken: T1.refresh },
            409,
            /saved with .+Second demo.+ already/,
        );
        assert.equal(await t.collection('ctrader_accounts').countDocuments({}), 1);
        for (const line of logged) for (const tok of EVERY_TOKEN) assert.ok(!line.includes(tok), line);
        // every refused attempt is audited, and a label that held a token is not written down with it
        const trail = JSON.stringify(await audit());
        for (const tok of EVERY_TOKEN) assert.ok(!trail.includes(tok), 'a token in the audit log');
        assert.ok(trail.includes('[withheld: it held a credential]'));
    });

    it('a rename and new tokens: sealed again, audited as "replaced", the values nowhere', async () => {
        const a = await admin();
        const id = (await save(a, DEMO2).expect(201)).body.id as string;
        const before = (await t.collection('ctrader_accounts').findOne({ label: 'Second demo' }))!;
        const res = await a.agent
            .patch(`/api/ctrader-accounts/${id}`)
            .set('x-csrf-token', a.csrf)
            .send({ label: 'Demo two', accessToken: T3.access, refreshToken: T3.refresh })
            .expect(200);
        assert.equal(res.body.label, 'Demo two');
        assert.deepEqual(res.body.accessToken, { set: true, last4: '7777' });
        const doc = (await t.collection('ctrader_accounts').findOne({ label: 'Demo two' }))!;
        assert.notEqual(doc.accessTokenSealed, before.accessTokenSealed);
        const row = (await audit()).find((r) => r.action === 'ctrader_account.update')!;
        assert.equal(row.detail.renamedTo, 'Demo two');
        assert.equal(row.detail.credentials, 'replaced');
        assert.ok(!JSON.stringify(row).includes(T3.access));

        await (await as('operator')).agent.patch(`/api/ctrader-accounts/${id}`).send({ label: 'x' }).expect(403);
        await a.agent.patch(`/api/ctrader-accounts/${id}`).set('x-csrf-token', a.csrf).send({}).expect(400);
        await a.agent
            .patch('/api/ctrader-accounts/64b0000000000000000000ff')
            .set('x-csrf-token', a.csrf)
            .send({ label: 'x' })
            .expect(404);
        // a change without the CSRF token of the session is refused like every other write
        await a.agent.patch(`/api/ctrader-accounts/${id}`).send({ label: 'No csrf' }).expect(403);
    });

    it('tokens that no longer open (API_KEY changed): the account says so and cannot be selected', async () => {
        const a = await admin();
        const id = (await save(a, DEMO2).expect(201)).body.id as string;
        // the same record as another API_KEY would have sealed it
        const other = deriveAccountKey('another-api-key-0123456789abcdef0123456789abcdef');
        await t.app
            .get<any>(getConnectionToken())
            .db.collection('ctrader_accounts')
            .updateOne(
                { _id: new Types.ObjectId(id) },
                { $set: { accessTokenSealed: sealSecret(T1.access, other, `${id}:access`) } },
            );
        const acc = (await list(a)).accounts[0];
        assert.equal(acc.readable, false);
        assert.deepEqual(acc.accessToken, { set: true, last4: null });
        const res = await select(a, { target: id, acknowledgeUnchecked: true }).expect(409);
        assert.match(String(res.body.message), /can no longer be read .* enter its tokens again/);
        assert.equal((await list(a)).selected, 'environment');
    });

    it('the demo role may press everything: nothing is saved, selected or removed', async () => {
        const a = await admin();
        const id = (await save(a, DEMO2).expect(201)).body.id as string;
        const d = await as('demo');
        const made = await save(d, REAL).expect(201);
        assert.equal(made.body.simulated, true);
        assert.equal(await t.collection('ctrader_accounts').countDocuments({}), 1);
        const picked = await select(d, { target: id, acknowledgeUnchecked: true }).expect(200);
        assert.equal(picked.body.simulated, true);
        const gone = await d.agent.delete(`/api/ctrader-accounts/${id}`).set('x-csrf-token', d.csrf).expect(200);
        assert.equal(gone.body.simulated, true);
        const body = await list(d);
        assert.equal(body.selected, 'environment');
        assert.equal(body.accounts.length, 1);
        assert.equal(ctrader().signInHeld, null);
        assert.ok(!JSON.stringify(body).includes(T1.access));
    });
});

describe('selecting the account in use', () => {
    beforeEach(fresh);

    it('is refused while the loop runs', async () => {
        const a = await admin();
        const id = (await save(a, DEMO2).expect(201)).body.id as string;
        automate().setAutomate(true);
        try {
            const res = await select(a, { target: id, acknowledgeUnchecked: true }).expect(409);
            assert.match(String(res.body.message), /Stop the loop first/);
            assert.equal((await list(a)).selected, 'environment');
            assert.equal(ctrader().signInHeld, null);
        } finally {
            automate().setAutomate(false);
        }
        const row = (await audit()).find((r) => r.action === 'ctrader_account.activate')!;
        assert.equal(row.success, false);
        assert.match(String(row.detail.error), /Stop the loop first/);
    });

    it('needs admin', async () => {
        const id = (await save(await admin(), DEMO2).expect(201)).body.id as string;
        await select(await as('operator'), { target: id, acknowledgeUnchecked: true }).expect(403);
        assert.equal((await list(await admin())).selected, 'environment');
    });

    it('not signed in: what could not be checked is named and has to be accepted', async () => {
        const a = await admin();
        const id = (await save(a, DEMO2).expect(201)).body.id as string;
        const refused = await select(a, { target: id }).expect(409);
        assert.match(String(refused.body.message), /^Not checked: the service is not signed in to the account in use/);
        assert.equal(refused.body.unchecked.length, 1);
        assert.equal((await list(a)).selected, 'environment');
        assert.equal(ctrader().signInHeld, null);

        const ok = await select(a, { target: id, acknowledgeUnchecked: true }).expect(200);
        assert.equal(ok.body.changed, true);
        assert.equal(ok.body.selected, id);
        assert.equal(ok.body.running, 'environment', 'this process keeps the account it started with');
        assert.equal(ok.body.restartRequired, true);
        assert.equal(ok.body.accounts[0].selected, true);
        assert.equal(ok.body.accounts[0].running, false);
        assert.equal(ok.body.environment.selected, false);
        assert.match(
            String(ok.body.signIn.held),
            /"Second demo" \(DEMO\) was selected in the app: restart the service/,
        );
    });

    it('a change signs the service out until a restart, keeps the loop off, and is audited and announced without a token', async () => {
        const a = await admin();
        const id = (await save(a, DEMO2).expect(201)).body.id as string;
        await select(a, { target: id, acknowledgeUnchecked: true }).expect(200);

        // signed out and staying out
        assert.match(String(ctrader().signInHeld), /restart the service to sign in with it/);
        assert.equal(ctrader().isAuthorized, false);
        const status = (await a.agent.get('/api/dashboard/status').expect(200)).body;
        assert.match(String(status.account.held), /restart the service/);
        assert.equal(status.account.source, 'environment', 'still the account this process started with');
        assert.equal(status.enabled, false);

        // one document says which account is selected
        const sel = (await t.collection('ctrader_account_selection').findOne({}))!;
        assert.equal(String(sel._id), 'active');
        assert.equal(String(sel.account), id);
        assert.equal(sel.changedBy, ADMIN.username);

        // the loop: off, and marked to stay off across the restart whatever the environment says
        assert.deepEqual(Object.keys(loopState()).sort(), ['at', 'hold', 'running']);
        assert.equal(loopState().running, false);
        assert.equal(loopState().hold, 'account-switch');
        // a stop keeps the mark; only a start by hand takes it away
        automate().setAutomate(false);
        assert.equal(loopState().hold, 'account-switch');
        automate().setAutomate(true);
        assert.equal(loopState().hold, undefined);
        assert.equal(loopState().running, true);
        automate().setAutomate(false);

        const row = (await audit()).find((r) => r.action === 'ctrader_account.activate' && r.success)!;
        assert.equal(row.target, 'Second demo');
        assert.deepEqual(row.detail, {
            label: 'Second demo',
            mode: 'DEMO',
            accountId: 777,
            signsInWith: 'its own',
            application: 'of the server',
            confirmedLive: false,
            acknowledgedUnchecked: true,
        });
        assert.ok(activity().some((m) => /cTrader account: "Second demo" \(DEMO\) selected by root/.test(m)));
        for (const text of [...activity(), JSON.stringify(await audit()), ...logged]) {
            for (const tok of EVERY_TOKEN) assert.ok(!text.includes(tok), text);
        }

        // the selected account and the one that runs cannot be removed
        const del = await a.agent.delete(`/api/ctrader-accounts/${id}`).set('x-csrf-token', a.csrf).expect(409);
        assert.match(String(del.body.message), /is the selected account/);
    });

    it('back to the account of the environment: selected again, signed in again, no restart needed', async () => {
        const a = await admin();
        const id = (await save(a, DEMO2).expect(201)).body.id as string;
        await select(a, { target: id, acknowledgeUnchecked: true }).expect(200);
        // signed out for the switch: nothing runs, so nothing is asked again
        const back = await select(a, { target: 'environment' }).expect(200);
        assert.equal(back.body.changed, true);
        assert.equal(back.body.selected, 'environment');
        assert.equal(back.body.restartRequired, false);
        assert.equal(back.body.signIn.held, null);
        assert.equal(ctrader().signInHeld, null);
        assert.equal(loopState().hold, 'account-switch', 'the loop still starts by hand only');
        // selecting what is selected already changes nothing
        const again = await select(a, { target: 'environment' }).expect(200);
        assert.equal(again.body.changed, false);
        // now the saved one can be removed
        const del = await a.agent.delete(`/api/ctrader-accounts/${id}`).set('x-csrf-token', a.csrf).expect(200);
        assert.deepEqual(del.body, { removed: true, label: 'Second demo', next: [] });
        assert.equal(await t.collection('ctrader_accounts').countDocuments({}), 0);
        assert.ok((await audit()).some((r) => r.action === 'ctrader_account.remove' && r.success));
    });

    it('signed in: refused while the account has a waiting order or a position the bot opened; a position opened by hand does not stop it', async () => {
        const a = await admin();
        const id = (await save(a, DEMO2).expect(201)).body.id as string;
        patch(ctrader(), 'isAuthorized', true);
        let rec: object = { position: [], order: [{ orderId: 1, closingOrder: false, limitPrice: 1.1 }] };
        patch(ctrader(), 'getPositions', () => Promise.resolve(rec));

        let res = await select(a, { target: id }).expect(409);
        assert.match(String(res.body.message), /still has 1 waiting order\. Close and cancel them first/);

        // a position the bot has an order record of, and its stop order (a closing order, not a waiting one)
        await t.collection('orders').insertMany([
            {
                uuid: 'gold-swing-1',
                positionId: 501,
                symbol: 'XAUUSD',
                volume: 0.1,
                orderType: 'LIMIT',
                side: 'BUY',
                status: 'FILLED',
                strategy: 'GOLD_AI',
            },
        ]);
        rec = { position: [{ positionId: 501 }, { positionId: 502 }], order: [{ orderId: 2, closingOrder: true }] };
        res = await select(a, { target: id }).expect(409);
        assert.match(String(res.body.message), /still has 1 open position the bot opened\. Close/);
        rec = { position: [{ positionId: 501 }], order: [{ orderId: 3 }, { orderId: 4 }] };
        res = await select(a, { target: id }).expect(409);
        assert.match(String(res.body.message), /1 open position the bot opened and 2 waiting orders/);
        assert.equal((await list(a)).selected, 'environment');

        // only a position opened by hand: everything was checked, nothing to accept
        rec = { position: [{ positionId: 502 }], order: [{ orderId: 2, closingOrder: true }] };
        const ok = await select(a, { target: id }).expect(200);
        assert.deepEqual(ok.body.unchecked, []);
        assert.equal(ok.body.selected, id);
    });

    it('signed in but the account does not answer: not checked, to be accepted', async () => {
        const a = await admin();
        const id = (await save(a, DEMO2).expect(201)).body.id as string;
        patch(ctrader(), 'isAuthorized', true);
        patch(ctrader(), 'getPositions', () => Promise.reject(new Error('Request ProtoOAReconcileReq timed out')));
        const res = await select(a, { target: id }).expect(409);
        assert.match(
            String(res.body.message),
            /did not answer, so its open positions and waiting orders were not read/,
        );
        assert.ok(!res.body.message.includes('ProtoOAReconcileReq'), 'the broker error stays in the log');
    });

    it("the Actor's loop: refused while it runs, to be accepted when the Actor does not answer", async () => {
        const a = await admin();
        const id = (await save(a, DEMO2).expect(201)).body.id as string;
        patch(ctrader(), 'isAuthorized', true);
        patch(ctrader(), 'getPositions', () => Promise.resolve({ position: [], order: [] }));

        patch(actor(), 'state', () =>
            Promise.resolve({ available: true, isRunning: true, symbols: ['XAUUSD'], mode: 'SONIC' }),
        );
        const running = await select(a, { target: id, acknowledgeUnchecked: true }).expect(409);
        assert.match(String(running.body.message), /Stop the Actor's strategy loop first/);

        patch(actor(), 'state', () => Promise.resolve({ available: false, reason: 'Actor unreachable' }));
        const silent = await select(a, { target: id }).expect(409);
        assert.match(String(silent.body.message), /^Not checked: the Actor does not answer/);
        assert.equal((await list(a)).selected, 'environment');

        patch(actor(), 'state', () =>
            Promise.resolve({ available: true, isRunning: false, symbols: [], mode: 'SONIC' }),
        );
        const ok = await select(a, { target: id }).expect(200);
        assert.deepEqual(ok.body.unchecked, []);
    });

    it('a LIVE account needs the word LIVE, checked on the server, and the audit row says it was given', async () => {
        const a = await admin();
        const id = (await save(a, REAL).expect(201)).body.id as string;
        for (const body of [
            { target: id, acknowledgeUnchecked: true },
            { target: id, acknowledgeUnchecked: true, confirm: 'live' },
            { target: id, acknowledgeUnchecked: true, confirm: 'YES' },
        ]) {
            const res = await select(a, body).expect(400);
            assert.match(
                String(res.body.message),
                /"Real account" is a LIVE account \(real money\): type LIVE to confirm/,
            );
        }
        assert.equal((await list(a)).selected, 'environment');
        assert.equal(ctrader().signInHeld, null);
        await select(await as('operator'), { target: id, acknowledgeUnchecked: true, confirm: 'LIVE' }).expect(403);

        const ok = await select(a, { target: id, acknowledgeUnchecked: true, confirm: 'LIVE' }).expect(200);
        assert.equal(ok.body.selected, id);
        assert.match(String(ok.body.signIn.held), /"Real account" \(LIVE\) was selected in the app/);
        // still DEMO until the restart: this process never signs in as the LIVE account
        assert.equal((await a.agent.get('/api/dashboard/status').expect(200)).body.accountMode, 'DEMO');
        const rows = (await audit()).filter((r) => r.action === 'ctrader_account.activate');
        const good = rows.find((r) => r.success)!;
        assert.equal(good.detail.confirmedLive, true);
        assert.equal(good.detail.mode, 'LIVE');
        assert.equal(rows.filter((r) => !r.success).length, 3, 'every refused attempt is in the audit log too');
    });

    it('unknown targets are refused', async () => {
        const a = await admin();
        await select(a, { target: '64b0000000000000000000ff', acknowledgeUnchecked: true }).expect(404);
        await select(a, { target: 'DEMO' }).expect(400);
        await select(a, {}).expect(400);
    });
});

describe("the application an account signs in under: the server's, or its own", () => {
    beforeEach(fresh);

    const OWN_APP = { clientId: '20481_ownAppClientId0001xyz9', clientSecret: 'own-app-secret-JJJJ0000' };
    const APP_SECRETS = [OWN_APP.clientSecret, SERVER_APP.clientSecret];
    const WITH_APP = { ...DEMO2, ...OWN_APP };
    const patchAccount = (a: Session, id: string, body: object) =>
        a.agent.patch(`/api/ctrader-accounts/${id}`).set('x-csrf-token', a.csrf).send(body);
    const nowhere = async (texts: string[]) => {
        for (const text of [...texts, JSON.stringify(await audit()), ...activity(), ...logged]) {
            for (const secret of APP_SECRETS)
                assert.ok(!text.includes(secret), 'a client secret is somewhere it must not be');
            assert.ok(!text.includes(OWN_APP.clientId), 'the whole client id is somewhere it need not be');
        }
    };

    it("the server's application is the default: said in the list with the end of APP_ID, and a record stays as it was before applications", async () => {
        const a = await admin();
        const made = (await save(a, DEMO2).expect(201)).body;
        assert.equal(made.application, 'server');
        assert.deepEqual(made.clientId, { set: false, last4: null });
        assert.deepEqual(made.clientSecret, { set: false });
        const body = await list(await as('operator'));
        assert.deepEqual(body.serverApplication, { available: true, clientIdLast4: '0077' });
        assert.equal(body.accounts[0].application, 'server');
        // at rest: nothing about an application is written for an account that uses the server's
        const doc = (await t.collection('ctrader_accounts').findOne({ label: 'Second demo' }))!;
        for (const field of ['application', 'clientIdSealed', 'clientSecretSealed']) {
            assert.ok(!(field in doc), `${field} written for an account under the server's application`);
        }
        const text = JSON.stringify(body);
        assert.ok(!text.includes(SERVER_APP.clientId) && !text.includes(SERVER_APP.clientSecret));
    });

    it('its own application: sealed like the tokens; the secret is in no answer, audit row, activity line or log line, the client id by its end only', async () => {
        const a = await admin();
        const res = await save(a, WITH_APP).expect(201);
        assert.equal(res.body.application, 'own');
        assert.deepEqual(res.body.clientId, { set: true, last4: 'xyz9' });
        assert.deepEqual(res.body.clientSecret, { set: true }, 'of the secret: saved or not, nothing else');
        assert.equal(res.body.tokens, 'own');
        assert.equal(res.body.readable, true);

        const doc = (await t.collection('ctrader_accounts').findOne({ label: 'Second demo' }))!;
        assert.equal(doc.application, 'own');
        assert.match(String(doc.clientIdSealed), /^v1:/);
        assert.match(String(doc.clientSecretSealed), /^v1:/);
        const stored = JSON.stringify(doc);
        assert.ok(
            !stored.includes(OWN_APP.clientSecret) && !stored.includes(OWN_APP.clientId),
            'in plain text on the record',
        );

        const row = (await audit()).find((r) => r.action === 'ctrader_account.create')!;
        assert.deepEqual(row.detail, {
            label: 'Second demo',
            mode: 'DEMO',
            accountId: 777,
            signsInWith: 'its own',
            application: 'its own',
        });
        const seen = await list(await as('operator'));
        assert.equal(seen.accounts[0].application, 'own');
        await nowhere([JSON.stringify(res.body), JSON.stringify(seen)]);

        // it can be selected like any other; the audit row says which application without naming it
        const ok = await select(a, { target: res.body.id as string, acknowledgeUnchecked: true }).expect(200);
        assert.equal(ok.body.selected, res.body.id);
        const picked = (await audit()).find((r) => r.action === 'ctrader_account.activate' && r.success)!;
        assert.equal(picked.detail.application, 'its own');
        await nowhere([JSON.stringify(ok.body)]);
    });

    it('refuses what cannot work, in plain words and without repeating a secret', async () => {
        const a = await admin();
        const bad = async (body: object, status: number, message: RegExp) => {
            const res = await save(a, body).expect(status);
            const text = JSON.stringify(res.body);
            assert.match(text, message);
            for (const secret of [...APP_SECRETS, ...EVERY_TOKEN]) assert.ok(!text.includes(secret), text);
        };
        // an application is a client id and a client secret, both
        await bad({ ...DEMO2, clientId: OWN_APP.clientId }, 400, /needs a client id and a client secret/);
        await bad({ ...DEMO2, clientSecret: OWN_APP.clientSecret }, 400, /needs a client id and a client secret/);
        await bad({ ...WITH_APP, clientSecret: 'has a space in it' }, 400, /clientSecret must be one run/);
        await bad({ ...WITH_APP, clientId: 'short' }, 400, /clientId must be 8 to 200/);
        await bad({ ...WITH_APP, clientSecret: OWN_APP.clientId }, 400, /two different values/);
        await bad({ ...WITH_APP, label: `x ${OWN_APP.clientSecret}` }, 400, /label/);
        // tokens are issued to one application: its own application without its own tokens cannot sign in
        await bad(
            { label: 'No tokens', mode: 'DEMO', accountId: 5, ...OWN_APP },
            400,
            /An account with its own application needs its own tokens/,
        );
        // the server's own tokens belong to the server's application
        await bad(
            {
                label: 'Server tokens',
                mode: 'DEMO',
                accountId: 5,
                ...OWN_APP,
                accessToken: ENV_TOKENS.access,
                refreshToken: T3.refresh,
            },
            400,
            /issued to the server's application: an account with its own application needs the tokens issued to that application/,
        );
        // the server's application is chosen, not entered again
        await bad(
            { ...WITH_APP, clientId: SERVER_APP.clientId },
            400,
            /client id of the server's own application: choose the server's application/,
        );
        // one pair of tokens belongs to one application and one account
        await save(a, DEMO2).expect(201);
        await bad(
            {
                label: 'Same pair',
                mode: 'DEMO',
                accountId: 6,
                ...OWN_APP,
                accessToken: T1.access,
                refreshToken: T3.refresh,
            },
            409,
            /saved with .+Second demo.+ already, under another application\. One set of tokens belongs to one application/,
        );
        assert.equal(await t.collection('ctrader_accounts').countDocuments({}), 1);
        await nowhere([]);
    });

    it('two accounts may share one application of their own, each with its own tokens', async () => {
        const a = await admin();
        await save(a, WITH_APP).expect(201);
        await save(a, { ...REAL, ...OWN_APP }).expect(201);
        // the same pair twice under the same application is still one chain in two places
        const res = await save(a, {
            label: 'Third',
            mode: 'DEMO',
            accountId: 9,
            ...OWN_APP,
            accessToken: T2.access,
        }).expect(409);
        assert.match(String(res.body.message), /saved with "Real account" already\. One set of tokens/);
        assert.ok(!String(res.body.message).includes('under another application'));
    });

    it("changing the application: the tokens of the new one come with it, and going back to the server's removes what was saved", async () => {
        const a = await admin();
        const id = (await save(a, DEMO2).expect(201)).body.id as string;

        // its tokens were issued to the server's application: another application needs its own
        let res = await patchAccount(a, id, { application: 'own', ...OWN_APP }).expect(400);
        assert.match(
            String(res.body.message),
            /Tokens are issued to one application: enter the access token and the refresh token/,
        );
        await patchAccount(a, id, { application: 'own' }).expect(400);
        await patchAccount(a, id, { application: 'own', clientId: OWN_APP.clientId }).expect(400);
        await patchAccount(a, id, { clientSecret: OWN_APP.clientSecret }).expect(400);
        await patchAccount(a, id, { application: 'server', ...OWN_APP }).expect(400);
        assert.equal((await list(a)).accounts[0].application, 'server');

        const own = await patchAccount(a, id, { ...OWN_APP, accessToken: T3.access, refreshToken: T3.refresh }).expect(
            200,
        );
        assert.equal(own.body.application, 'own');
        assert.deepEqual(own.body.clientId, { set: true, last4: 'xyz9' });
        assert.deepEqual(own.body.accessToken, { set: true, last4: '7777' });
        let row = (await audit()).find((r) => r.action === 'ctrader_account.update' && r.success)!;
        assert.equal(row.detail.applicationChange, 'its own, entered');
        assert.equal(row.detail.credentials, 'replaced');

        // the secret of the same application entered again: the same application, the tokens stay
        const before = (await t.collection('ctrader_accounts').findOne({ label: 'Second demo' }))!;
        await patchAccount(a, id, { clientSecret: 'own-app-secret-KKKK1111' }).expect(200);
        const after = (await t.collection('ctrader_accounts').findOne({ label: 'Second demo' }))!;
        assert.notEqual(after.clientSecretSealed, before.clientSecretSealed);
        assert.equal(after.accessTokenSealed, before.accessTokenSealed);
        // another client id is another application: its tokens come with it
        res = await patchAccount(a, id, {
            clientId: '30999_anotherAppClientId55',
            clientSecret: 'another-app-secret-LLLL2222',
        }).expect(400);
        assert.match(String(res.body.message), /Tokens are issued to one application/);
        // its own application cannot sign in with the server's tokens
        res = await patchAccount(a, id, { useServerTokens: true }).expect(400);
        assert.match(String(res.body.message), /An account with its own application needs its own tokens/);

        // back to the server's application: with the server's tokens, or with tokens issued to it
        res = await patchAccount(a, id, { application: 'server' }).expect(400);
        assert.match(
            String(res.body.message),
            /enter tokens issued to the server's application, or choose the server's tokens/,
        );
        await patchAccount(a, id, { application: 'server', useServerTokens: true, accessToken: T2.access }).expect(400);
        const back = await patchAccount(a, id, { application: 'server', useServerTokens: true }).expect(200);
        assert.equal(back.body.application, 'server');
        assert.equal(back.body.tokens, 'server');
        assert.deepEqual(back.body.clientId, { set: false, last4: null });
        const doc = (await t.collection('ctrader_accounts').findOne({ label: 'Second demo' }))!;
        for (const field of ['application', 'clientIdSealed', 'clientSecretSealed']) {
            assert.ok(!(field in doc), `${field} is still on the record`);
        }
        assert.equal(doc.accessTokenSealed, null);
        row = (await audit()).find((r) => r.action === 'ctrader_account.update' && r.success)!;
        assert.equal(row.detail.applicationChange, 'that of the server from now on');
        await nowhere([JSON.stringify(back.body)]);
        for (const text of [JSON.stringify(await audit()), ...logged]) {
            assert.ok(!text.includes('own-app-secret-KKKK1111') && !text.includes('another-app-secret-LLLL2222'));
        }
    });

    it('an application that no longer opens (API_KEY changed): the account says so and cannot be selected', async () => {
        const a = await admin();
        const id = (await save(a, WITH_APP).expect(201)).body.id as string;
        const other = deriveAccountKey('another-api-key-0123456789abcdef0123456789abcdef');
        await t.app
            .get<any>(getConnectionToken())
            .db.collection('ctrader_accounts')
            .updateOne(
                { _id: new Types.ObjectId(id) },
                { $set: { clientSecretSealed: sealSecret(OWN_APP.clientSecret, other, `${id}:clientSecret`) } },
            );
        const acc = (await list(a)).accounts[0];
        assert.equal(acc.readable, false);
        assert.deepEqual(acc.clientSecret, { set: true });
        const res = await select(a, { target: id, acknowledgeUnchecked: true }).expect(409);
        assert.match(
            String(res.body.message),
            /The application or the tokens saved with "Second demo" can no longer be read/,
        );
    });
});

describe('every refusal says what to do, and every change that worked says what is left', () => {
    beforeEach(fresh);

    const OWN_APP = { clientId: '20481_ownAppClientId0001xyz9', clientSecret: 'own-app-secret-JJJJ0000' };
    const patchAccount = (a: Session, id: string, body: object) =>
        a.agent.patch(`/api/ctrader-accounts/${id}`).set('x-csrf-token', a.csrf).send(body);
    const remove = (a: Session, id: string) =>
        a.agent.delete(`/api/ctrader-accounts/${id}`).set('x-csrf-token', a.csrf);
    /** a refusal: its status, `message` as before, and steps that are sentences and hold no secret */
    const guided = (res: { status: number; body: Record<string, any> }, status: number, firstStep: RegExp) => {
        assert.equal(res.status, status, JSON.stringify(res.body));
        assert.equal(typeof res.body.message, 'string');
        assert.ok(Array.isArray(res.body.steps) && res.body.steps.length >= 1, `no steps: ${JSON.stringify(res.body)}`);
        assert.match(String(res.body.steps[0]), firstStep);
        const text = JSON.stringify(res.body);
        for (const secret of [
            ...EVERY_TOKEN,
            OWN_APP.clientSecret,
            OWN_APP.clientId,
            SERVER_APP.clientSecret,
            SERVER_APP.clientId,
        ]) {
            assert.ok(!text.includes(secret), `a secret in a refusal: ${text}`);
        }
    };

    it('saving and changing: each thing that cannot work comes back with its steps', async () => {
        const a = await admin();
        const id = (await save(a, DEMO2).expect(201)).body.id as string;
        const other = { label: 'Other', mode: 'DEMO', accountId: 5 };
        const cases: Array<[string, () => Promise<{ status: number; body: Record<string, any> }>, number, RegExp]> = [
            [
                'a refresh token alone',
                () => save(a, { ...other, refreshToken: T3.refresh }),
                400,
                /^Enter the access token in the Access token field/,
            ],
            [
                'a token in the label',
                () => save(a, { ...other, label: `x ${T3.access}`, accessToken: T3.access }),
                400,
                /^Clear the Label field/,
            ],
            [
                'the client secret in the label',
                () => save(a, { ...other, label: `x ${OWN_APP.clientSecret}`, ...OWN_APP, accessToken: T3.access }),
                400,
                /^Clear the Label field/,
            ],
            [
                'the same value twice',
                () => save(a, { ...other, accessToken: T3.access, refreshToken: T3.access }),
                400,
                /^Look at the two values/,
            ],
            [
                'half an application',
                () => save(a, { ...other, clientId: OWN_APP.clientId, accessToken: T3.access }),
                400,
                /keep "Enter my own" and fill in both/,
            ],
            [
                'client id and secret alike',
                () =>
                    save(a, {
                        ...other,
                        clientId: OWN_APP.clientId,
                        clientSecret: OWN_APP.clientId,
                        accessToken: T3.access,
                    }),
                400,
                /^Open the application at cTrader Open API/,
            ],
            [
                "the server's client id",
                () =>
                    save(a, {
                        ...other,
                        clientId: SERVER_APP.clientId,
                        clientSecret: OWN_APP.clientSecret,
                        accessToken: T3.access,
                    }),
                400,
                /choose "From the server's environment"/,
            ],
            [
                'its own application without its own tokens',
                () => save(a, { ...other, ...OWN_APP }),
                400,
                /^Create an access token and a refresh token for this account under its own application/,
            ],
            [
                "the server's tokens as its own",
                () => save(a, { ...other, accessToken: ENV_TOKENS.access }),
                400,
                /^Clear the Access token and Refresh token fields/,
            ],
            [
                "the server's tokens under its own application",
                () => save(a, { ...other, ...OWN_APP, accessToken: ENV_TOKENS.access }),
                400,
                /^Create an access token and a refresh token under the account's own application/,
            ],
            [
                'the same pair twice',
                () => save(a, { ...other, accessToken: T1.access }),
                409,
                /the same tokens are on the row "Second demo"/,
            ],
            [
                'the same account twice',
                () => save(a, { ...DEMO2, label: 'Again', accessToken: T3.access, refreshToken: T3.refresh }),
                409,
                /find the DEMO account with this account id/,
            ],
            [
                'an unknown account',
                () => patchAccount(a, '64b0000000000000000000ff', { label: 'x' }),
                404,
                /reload the page/,
            ],
            [
                'nothing to change',
                () => patchAccount(a, id, { useServerTokens: false }),
                400,
                /^Change the label, enter new tokens/,
            ],
            [
                "fields for the server's application",
                () => patchAccount(a, id, { application: 'server', ...OWN_APP }),
                400,
                /choose "Enter my own", then enter Client id/,
            ],
            [
                'both kinds of tokens',
                () => patchAccount(a, id, { useServerTokens: true, accessToken: T3.access }),
                400,
                /leave the Access token and Refresh token fields empty/,
            ],
            [
                'another application without its tokens',
                () => patchAccount(a, id, OWN_APP),
                400,
                /press "Change" on "Second demo"/,
            ],
        ];
        for (const [what, run, status, first] of cases) {
            try {
                guided(await run(), status, first);
            } catch (e) {
                throw new Error(`${what}: ${(e as Error).message}`, { cause: e });
            }
        }
        // back to the server's application without saying which tokens
        await patchAccount(a, id, { ...OWN_APP, accessToken: T3.access, refreshToken: T3.refresh }).expect(200);
        guided(await patchAccount(a, id, { application: 'server' }), 400, /press "Change" on "Second demo"/);
        guided(await patchAccount(a, id, { useServerTokens: true }), 400, /^Create an access token/);
        assert.equal(await t.collection('ctrader_accounts').countDocuments({}), 1);
    });

    it('selecting and removing: the loop, the Actor, what is open on the account, the word LIVE, the selected account', async () => {
        const a = await admin();
        const id = (await save(a, DEMO2).expect(201)).body.id as string;
        const live = (await save(a, REAL).expect(201)).body.id as string;

        guided(await select(a, { target: '64b0000000000000000000ff' }), 404, /reload the page/);
        guided(
            await select(a, { target: live, acknowledgeUnchecked: true }),
            400,
            /press "Use this account" on "Real account"/,
        );
        const notChecked = await select(a, { target: id });
        guided(notChecked, 409, /^Read what could not be checked/);
        assert.equal(notChecked.body.unchecked.length, 1, 'the list of what was not checked is still there');

        automate().setAutomate(true);
        try {
            const res = await select(a, { target: id, acknowledgeUnchecked: true });
            guided(res, 409, /^Bot page: press Stop/);
            assert.match(String(res.body.steps[2]), /press "Use this account" on "Second demo" again/);
            assert.match(String(res.body.steps.at(-1)), /^Bot page: press Start/);
        } finally {
            automate().setAutomate(false);
        }

        patch(ctrader(), 'isAuthorized', true);
        patch(ctrader(), 'getPositions', () => Promise.resolve({ position: [], order: [{ orderId: 1 }] }));
        const open = await select(a, { target: id });
        guided(open, 409, /^Trades, Open positions/);
        assert.equal(open.body.steps.length, 4);
        patch(ctrader(), 'getPositions', () => Promise.resolve({ position: [], order: [] }));
        patch(actor(), 'state', () =>
            Promise.resolve({ available: true, isRunning: true, symbols: [], mode: 'SONIC' }),
        );
        guided(await select(a, { target: id }), 409, /^Strategy page: press Stop/);
        patch(actor(), 'state', () =>
            Promise.resolve({ available: true, isRunning: false, symbols: [], mode: 'SONIC' }),
        );

        // tokens that no longer open
        const otherKey = deriveAccountKey('another-api-key-0123456789abcdef0123456789abcdef');
        await t.app
            .get<any>(getConnectionToken())
            .db.collection('ctrader_accounts')
            .updateOne(
                { _id: new Types.ObjectId(live) },
                { $set: { accessTokenSealed: sealSecret(T2.access, otherKey, `${live}:access`) } },
            );
        guided(await select(a, { target: live, confirm: 'LIVE' }), 409, /press "Change" on "Real account"/);

        // it works: what is left to do comes with the answer, stays on the list and in the status until the restart
        const ok = await select(a, { target: id }).expect(200);
        const left = ok.body.next as string[];
        assert.equal(left.length, 4);
        assert.match(left[0], /^Restart the service \(Coolify/);
        assert.match(left[1], /check that "Second demo" \(DEMO\) says "in use"/);
        assert.match(left[2], /^Settings, Risk limits/);
        assert.match(left[3], /^Bot page: press Start/);
        for (let i = 0; i < 2; i++) {
            const view = await list(a);
            assert.deepEqual(view.pendingSteps, left, 'still there on a later read');
            assert.deepEqual(view.signIn.steps, left);
            assert.deepEqual((await a.agent.get('/api/dashboard/status').expect(200)).body.account.steps, left);
        }
        // the selected account cannot be removed: how to get there
        const del = await remove(a, id);
        guided(del, 409, /press "Use this account" on another account/);
        assert.match(String(del.body.steps.at(-1)), /press "Remove" on "Second demo"/);
        guided(await remove(a, '64b0000000000000000000ff'), 404, /reload the page/);

        // back to the account this service started with: nothing to restart, only the loop to start
        const back = await select(a, { target: 'environment' }).expect(200);
        assert.deepEqual(back.body.next, [
            'Bot page: press Start when the loop is to run again. It stays off until you do.',
        ]);
        assert.deepEqual(back.body.pendingSteps, []);
        assert.deepEqual(back.body.signIn.steps, []);
        // every refused attempt is in the audit log with its message, and none of it holds a secret
        const trail = JSON.stringify(await audit());
        for (const secret of [...EVERY_TOKEN, OWN_APP.clientSecret]) assert.ok(!trail.includes(secret));
    });

    it('a change that worked says what is left: how to use a new account, and nothing after a change of one not in use', async () => {
        const a = await admin();
        const made = (await save(a, DEMO2).expect(201)).body;
        assert.deepEqual(made.next, [
            'Settings, cTrader account: press "Use this account" on "Second demo".',
            'Restart the service (Coolify: open the service and press Restart; on your own computer: stop it and start it again).',
            'Bot page: press Start. The loop stays off until you do.',
        ]);
        const real = (await save(a, REAL).expect(201)).body;
        assert.match(String(real.next[0]), /on "Real account" and type LIVE to confirm\.$/);
        // an account that is neither selected nor running: saved, nothing more to do
        const changed = (
            await patchAccount(a, made.id as string, { accessToken: T3.access, refreshToken: T3.refresh }).expect(200)
        ).body;
        assert.deepEqual(changed.next, []);
        // the selected one, before the restart it is waiting for: the restart and the start are still to do
        await select(a, { target: made.id as string, acknowledgeUnchecked: true }).expect(200);
        const waiting = (await patchAccount(a, made.id as string, { label: 'Demo two' }).expect(200)).body;
        assert.equal(waiting.next.length, 2);
        assert.match(String(waiting.next[0]), /^Restart the service/);
        assert.match(
            (await list(a)).pendingSteps[1] as string,
            /"Demo two" \(DEMO\)/,
            'the steps follow the new label',
        );
    });
});

describe('with nothing selected in the app, what the service keeps is as before', () => {
    before(fresh);

    it('an order record and a ledger row carry no account field, and the loop state file has its two fields', async () => {
        const orders = t.get<any>('orders/orders.service.js#OrdersService');
        await orders.createOrder({
            uuid: 'gold-swing-env-1',
            symbol: 'XAUUSD',
            volume: 0.1,
            orderType: 'LIMIT',
            side: 'BUY',
        });
        const order = (await t.collection('orders').findOne({ uuid: 'gold-swing-env-1' }))!;
        assert.ok(!('account' in order));

        const trades = t.get<any>('trades/trades.service.js#TradesService');
        await trades.recordOpen({
            dealId: 1,
            positionId: 9001,
            symbolId: 41,
            tradeSide: 1,
            filledVolume: 100,
            executionPrice: 2400,
            executionTimestamp: Date.now(),
        });
        const row = (await t.collection('trades').findOne({ positionId: 9001 }))!;
        assert.ok(!('account' in row));
        assert.equal((await trades.list({})).trades.length, 1);

        automate().setAutomate(true);
        automate().setAutomate(false);
        assert.deepEqual(Object.keys(loopState()).sort(), ['at', 'running']);
        assert.equal(existsSync(join(dirname(process.env.GOLD_SETTINGS_FILE!), 'ctrader-token.json')), false);
    });
});
