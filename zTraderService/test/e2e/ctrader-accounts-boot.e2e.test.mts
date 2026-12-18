/**
 * A start with an account saved in the app selected: the service is that account from its first
 * moment, and nothing of the account of the environment is read as its own.
 *
 * Before the app starts, the database holds a LIVE account with its own tokens, selected, and the
 * data directory holds the loop state and the day's trade memory the account of the environment
 * left behind. The environment says DEMO, account 111, GOLD_AUTOMATE_ENABLED=true and
 * GOLD_RESUME_LOOP=true with a loop that was running.
 *
 *  - mode, account and tokens are the saved account's (the status, the balance summary, the token source)
 *  - the loop is off although the environment and the saved state would start it
 *  - the trade memory of the other account is not restored
 *  - the ledger and the order records are the saved account's alone: read and written under its key
 *
 * No broker: cTrader points at a closed local port, so the sign-in itself never happens here.
 */
import { after, before, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, join, resolve } from 'node:path';
import request from 'supertest';
import { ADMIN, API_KEY, startApp, type TestApp } from './helpers/app.mts';

const require = createRequire(import.meta.url);
const DIST = resolve(import.meta.dirname, '../../dist');
const { deriveAccountKey, sealSecret } = require(join(DIST, 'ctrader/account-secrets.js'));

const RECORD = '64b0000000000000000000a1';
const TOKENS = { access: 'saved-access-token-AAAA1111', refresh: 'saved-refresh-token-BBBB2222' };
const ENV_TOKENS = { access: 'env-access-token-CCCC3333', refresh: 'env-refresh-token-DDDD4444' };
const today = new Date().toISOString().slice(0, 10);

let t: TestApp;
before(async () => {
    t = await startApp(
        {
            ACCESS_TOKEN: ENV_TOKENS.access,
            REFRESH_TOKEN: ENV_TOKENS.refresh,
            DEMO_ACCOUNT_ID: '111',
            GOLD_AUTOMATE_ENABLED: 'true',
            GOLD_RESUME_LOOP: 'true',
        },
        async ({ uri, scratch }) => {
            const mongoose = require('mongoose');
            const conn = await mongoose.createConnection(uri).asPromise();
            const key = deriveAccountKey(API_KEY);
            const _id = new mongoose.Types.ObjectId(RECORD);
            await conn.db.collection('ctrader_accounts').insertOne({
                _id,
                label: 'Real account',
                mode: 'LIVE',
                accountId: 888,
                tokens: 'own',
                accessTokenSealed: sealSecret(TOKENS.access, key, `${RECORD}:access`),
                refreshTokenSealed: sealSecret(TOKENS.refresh, key, `${RECORD}:refresh`),
                expiresAt: null,
                refreshedAt: null,
                createdBy: 'root',
                createdAt: new Date(),
                updatedAt: new Date(),
            });
            await conn.db.collection('ctrader_account_selection').insertOne({ _id: 'active', account: _id });
            await conn.close();
            // what the account of the environment left in the data directory: a running loop, a breakout placed today
            writeFileSync(
                join(scratch, 'loop-state.json'),
                JSON.stringify({ running: true, at: new Date().toISOString() }),
            );
            writeFileSync(
                join(scratch, 'day-state.json'),
                JSON.stringify({
                    breakout_signalled: {},
                    breakout_done: { 'XAUUSD:intraday:BUY': today },
                    scalp_count: {},
                }),
            );
        },
    );
});
after(async () => {
    await t.close();
});

const ctrader = () => t.get<Record<string, any>>('ctrader/ctrader.service.js#CtraderService');
const automate = () => t.get<any>('gold/gold-automate.service.js#GoldAutomateService');
const dataFile = (name: string) => join(dirname(process.env.GOLD_SETTINGS_FILE!), name);
async function admin() {
    const agent = request.agent(t.server);
    const res = await agent.post('/api/auth/login').send(ADMIN).expect(200);
    return { agent, csrf: res.body.csrfToken as string };
}

describe('a start with a saved LIVE account selected', () => {
    it('the service is that account: mode, id, label and its own tokens, whatever the environment says', async () => {
        const a = await admin();
        const status = (await a.agent.get('/api/dashboard/status').expect(200)).body;
        assert.equal(status.accountMode, 'LIVE');
        assert.deepEqual(status.account, {
            source: 'app',
            label: 'Real account',
            mode: 'LIVE',
            accountId: 888,
            authorized: false,
            held: null,
            steps: [],
        });
        assert.equal((await a.agent.get('/api/dashboard/account').expect(200)).body.mode, 'LIVE');
        assert.equal(ctrader().accountScope, 'LIVE:888');
        // a test run goes to the stub it names; outside a test, to the live endpoint (test/ctrader-accounts.test.js)
        assert.equal(ctrader().endpoint().host, '127.0.0.1');
        assert.equal(ctrader().endpoint().mode, 'LIVE');

        const tokens = t.get<any>('ctrader/ctrader-token.service.js#CtraderTokenService');
        assert.equal(tokens.accessToken, TOKENS.access);
        assert.equal(tokens.status().source, 'account');
        assert.equal(tokens.status().canRefresh, true);
        assert.equal(existsSync(dataFile('ctrader-token.json')), false);

        const list = (await a.agent.get('/api/ctrader-accounts').expect(200)).body;
        assert.equal(list.selected, RECORD);
        assert.equal(list.running, RECORD);
        assert.equal(list.restartRequired, false);
        assert.equal(list.accounts[0].running, true);
        assert.equal(list.environment.running, false);
        const text = JSON.stringify([status, list]);
        for (const tok of [...Object.values(TOKENS), ...Object.values(ENV_TOKENS)]) assert.ok(!text.includes(tok));
    });

    it('the loop is off although GOLD_AUTOMATE_ENABLED, GOLD_RESUME_LOOP and the saved state would start it', async () => {
        assert.equal(automate().isEnabled(), false);
        const a = await admin();
        assert.equal((await a.agent.get('/api/dashboard/status').expect(200)).body.enabled, false);
        const feed = (await a.agent.get('/api/dashboard/activity?after=0').expect(200)).body.entries as Array<{
            message: string;
        }>;
        assert.ok(
            feed.some((e) =>
                /The cTrader account was changed in the app since the loop last ran: the loop stays off/.test(
                    e.message,
                ),
            ),
            feed.map((e) => e.message).join(' | '),
        );
        assert.ok(!feed.some((e) => /Loop resumed after a restart/.test(e.message)));

        // started by hand: it runs, and the saved state is this account's from now on
        await a.agent.post('/api/dashboard/automate').set('x-csrf-token', a.csrf).send({ enabled: true }).expect(201);
        assert.equal(automate().isEnabled(), true);
        const saved = JSON.parse(readFileSync(dataFile('loop-state.json'), 'utf8'));
        assert.equal(saved.running, true);
        assert.equal(saved.account, 'LIVE:888');
        assert.equal(saved.hold, undefined);
        await a.agent.post('/api/dashboard/automate').set('x-csrf-token', a.csrf).send({ enabled: false }).expect(201);
    });

    it("the day's trade memory of the other account is not this account's", () => {
        assert.equal(
            automate().breakoutDone.size,
            0,
            'the breakout the other account placed today is not remembered here',
        );
        automate().breakoutDone.set('EURUSD:intraday:SELL', today);
        automate().persistDayState();
        const saved = JSON.parse(readFileSync(dataFile('day-state.json'), 'utf8'));
        assert.equal(saved.account, 'LIVE:888');
        assert.deepEqual(saved.breakout_done, { 'EURUSD:intraday:SELL': today });
        automate().breakoutDone.clear();
    });

    it('the ledger is this account alone: rows of the environment are neither listed nor counted, and new rows carry its key', async () => {
        const now = Date.now();
        const row = (positionId: number, extra: object) => ({
            positionId,
            symbol: 'XAUUSD',
            symbolId: 41,
            side: 'BUY',
            lots: 0.1,
            digits: 2,
            entry: 2400,
            openedAt: new Date(now - 3_600_000),
            closedAt: new Date(now - 1_800_000),
            status: 'CLOSED',
            closedLots: 0.1,
            closeDealIds: [],
            grossUsd: 100,
            commissionUsd: 0,
            swapUsd: 0,
            netUsd: 100,
            ...extra,
        });
        await t.collection('trades').insertMany([
            row(1001, {}), // the account of the environment: no key
            row(1002, { status: 'OPEN', closedAt: undefined, netUsd: 0, grossUsd: 0 }),
            row(2001, { account: 'LIVE:888', netUsd: 7, grossUsd: 7 }),
            row(3001, { account: 'DEMO:777', netUsd: 50, grossUsd: 50 }),
        ]);
        const trades = t.get<any>('trades/trades.service.js#TradesService');
        const listed = await trades.list({});
        assert.deepEqual(
            listed.trades.map((r: { positionId: number }) => r.positionId),
            [2001],
        );
        assert.deepEqual(listed.summary, { open: 0, closed: 1, wins: 1, net_usd: 7, gross_usd: 7 });
        assert.deepEqual([...(await trades.closeReasons([1001, 2001])).keys()], []);

        // an opening fill on this account: a row under its key
        await trades.recordOpen({
            dealId: 5,
            positionId: 2002,
            symbolId: 41,
            tradeSide: 1,
            filledVolume: 100,
            executionPrice: 2410,
            executionTimestamp: now,
        });
        assert.equal((await t.collection('trades').findOne({ positionId: 2002 }))!.account, 'LIVE:888');

        // the open row of the other account is not an orphan of this one: a reconcile leaves it open and asks no history for it
        const asked: number[][] = [];
        Object.defineProperty(ctrader(), 'isAuthorized', { value: true, configurable: true });
        ctrader().getPositions = () =>
            Promise.resolve({
                position: [
                    {
                        positionId: 2002,
                        price: 2410,
                        tradeData: { symbolId: 41, tradeSide: 1, volume: 100, openTimestamp: now },
                    },
                ],
            });
        ctrader().getDealList = (from: number, to: number) => {
            asked.push([from, to]);
            return Promise.resolve({ deal: [] });
        };
        trades.backfilled = true;
        try {
            await trades.reconcile();
        } finally {
            delete ctrader().isAuthorized;
            delete ctrader().getPositions;
            delete ctrader().getDealList;
        }
        assert.deepEqual(asked, [], 'no deal history is read for the other account’s open position');
        assert.equal((await t.collection('trades').findOne({ positionId: 1002 }))!.status, 'OPEN');

        // a position id another account's row holds already: left alone, said once, and the rest goes on
        await trades
            .recordOpen({
                dealId: 6,
                positionId: 1001,
                symbolId: 41,
                tradeSide: 1,
                filledVolume: 100,
                executionPrice: 2410,
                executionTimestamp: now,
            })
            .then(
                () => assert.fail('the row of the other account must not be taken over'),
                (e: { code?: number }) => assert.equal(e.code, 11000),
            );
        assert.ok(!('account' in (await t.collection('trades').findOne({ positionId: 1001 }))!));
    });

    it('order records: written under its key, and a position id is never matched to an order of another account', async () => {
        await t.collection('orders').insertMany([
            // the same position id on the account of the environment, placed by the bot there
            {
                uuid: 'gold-swing-env',
                positionId: 4001,
                symbol: 'XAUUSD',
                volume: 0.1,
                orderType: 'LIMIT',
                side: 'BUY',
                status: 'FILLED',
                strategy: 'GOLD_AI',
            },
        ]);
        const orders = t.get<any>('orders/orders.service.js#OrdersService');
        assert.deepEqual(
            await orders.findByPositionIds([4001]),
            [],
            'a position of this account is not the bot’s because another account had that id',
        );
        await orders.createOrder({
            uuid: 'gold-swing-live',
            positionId: 4001,
            symbol: 'XAUUSD',
            volume: 0.1,
            orderType: 'LIMIT',
            side: 'SELL',
            strategy: 'GOLD_AI',
        });
        assert.equal((await t.collection('orders').findOne({ uuid: 'gold-swing-live' }))!.account, 'LIVE:888');
        const mine = await orders.findByPositionIds([4001]);
        assert.deepEqual(
            mine.map((o: { uuid: string }) => o.uuid),
            ['gold-swing-live'],
        );
        // the ledger links a position to this account's order only
        const trades = t.get<any>('trades/trades.service.js#TradesService');
        await trades.recordOpen({
            dealId: 9,
            positionId: 4001,
            symbolId: 41,
            tradeSide: 2,
            filledVolume: 100,
            executionPrice: 2400,
            executionTimestamp: Date.now(),
        });
        assert.equal((await t.collection('trades').findOne({ positionId: 4001 }))!.orderUuid, 'gold-swing-live');
    });

    it('the application of the account a process started with is fixed while it runs: a change is refused, new tokens are not', async () => {
        const a = await admin();
        const patch = (body: object) =>
            a.agent.patch(`/api/ctrader-accounts/${RECORD}`).set('x-csrf-token', a.csrf).send(body);
        const own = {
            clientId: '20481_ownAppClientId0001xyz9',
            clientSecret: 'own-app-secret-JJJJ0000',
            accessToken: 'new-access-token-EEEE5555',
            refreshToken: 'new-refresh-token-FFFF6666',
        };
        const res = await patch(own).expect(409);
        assert.match(
            String(res.body.message),
            /"Real account" is the account this service started with, and its application is fixed until the service stops\. Select another account, restart the service, then change its application/,
        );
        assert.ok(!JSON.stringify(res.body).includes(own.clientSecret));
        const kind = await patch({ useServerTokens: true }).expect(409);
        assert.match(String(kind.body.message), /is the account in use and signs in with its own tokens/);
        const doc = (await t.collection('ctrader_accounts').findOne({ label: 'Real account' }))!;
        assert.ok(!('application' in doc) && !('clientIdSealed' in doc), 'nothing of the refused change was written');
        // new tokens for the same application are in force at once, as before
        await patch({ accessToken: own.accessToken, refreshToken: own.refreshToken }).expect(200);
        assert.equal(t.get<any>('ctrader/ctrader-token.service.js#CtraderTokenService').accessToken, own.accessToken);
        const trail = (await t.get<any>('audit/audit.service.js#AuditService').list(50)).items as Array<
            Record<string, any>
        >;
        assert.ok(!JSON.stringify(trail).includes(own.clientSecret), 'the refused secret is not in the audit log');
    });

    it("a server without an application of its own: an account needs its own, and one that would use the server's is not saved or selected", async () => {
        // this suite runs with APP_ID / APP_SECRET unset
        const a = await admin();
        const post = (path: string, body: object) => a.agent.post(path).set('x-csrf-token', a.csrf).send(body);
        const list = (await a.agent.get('/api/ctrader-accounts').expect(200)).body;
        assert.deepEqual(list.serverApplication, { available: false, clientIdLast4: null });
        const base = {
            label: 'Demo two',
            mode: 'DEMO',
            accountId: 777,
            accessToken: 'demo-two-access-token-1111',
            refreshToken: 'demo-two-refresh-token-2222',
        };
        const none = await post('/api/ctrader-accounts', base).expect(400);
        assert.match(
            String(none.body.message),
            /The server has no application of its own \(APP_ID \/ APP_SECRET are not set\): enter the account's own application/,
        );
        const made = await post('/api/ctrader-accounts', {
            ...base,
            clientId: '20481_ownAppClientId0001xyz9',
            clientSecret: 'own-app-secret-JJJJ0000',
        }).expect(201);
        assert.equal(made.body.application, 'own');
        // a record from before (the server's application) cannot be selected while the server has none
        await t.collection('ctrader_accounts').insertMany([
            {
                label: 'Older',
                mode: 'DEMO',
                accountId: 555,
                tokens: 'server',
                accessTokenSealed: null,
                refreshTokenSealed: null,
                createdAt: new Date(),
                updatedAt: new Date(),
            },
        ]);
        const older = (await a.agent.get('/api/ctrader-accounts').expect(200)).body.accounts.find(
            (x: { label: string }) => x.label === 'Older',
        );
        assert.equal(older.application, 'server');
        const refused = await post('/api/ctrader-accounts/activate', {
            target: older.id,
            acknowledgeUnchecked: true,
        }).expect(400);
        assert.match(String(refused.body.message), /The server has no application of its own/);
    });

    it('back to the account of the environment: selected for the next start, signed out now', async () => {
        const a = await admin();
        const res = await a.agent
            .post('/api/ctrader-accounts/activate')
            .set('x-csrf-token', a.csrf)
            .send({ target: 'environment', acknowledgeUnchecked: true })
            .expect(200);
        assert.equal(res.body.selected, 'environment');
        assert.equal(res.body.running, RECORD);
        assert.equal(res.body.restartRequired, true);
        assert.match(
            String(res.body.signIn.held),
            /"Server environment" \(DEMO\) was selected in the app: restart the service/,
        );
        // this process stays the LIVE account in everything it reports until it is restarted
        assert.equal((await a.agent.get('/api/dashboard/status').expect(200)).body.accountMode, 'LIVE');
        // the account it started with cannot be removed under it
        const del = await a.agent.delete(`/api/ctrader-accounts/${RECORD}`).set('x-csrf-token', a.csrf).expect(409);
        assert.match(String(del.body.message), /is the account this service started with/);
    });
});
