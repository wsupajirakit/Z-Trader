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
const EVERY_TOKEN = [...Object.values(ENV_TOKENS), ...Object.values(T1), ...Object.values(T2), ...Object.values(T3)];

let t: TestApp;
before(async () => {
    t = await startApp({ ACCESS_TOKEN: ENV_TOKENS.access, REFRESH_TOKEN: ENV_TOKENS.refresh, DEMO_ACCOUNT_ID: '111' });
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
        assert.deepEqual(del.body, { removed: true, label: 'Second demo' });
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
