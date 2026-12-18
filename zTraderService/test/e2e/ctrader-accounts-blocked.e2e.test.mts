/**
 * A start at which the service cannot sign in with the account selected in the app: here, its
 * tokens were sealed under another API_KEY. The service signs in with nothing (never with another
 * account), says why and what to do, step by step, in the status, on the panel's list and in the
 * System log, and the account can be mended in place: new tokens, then a restart.
 */
import { after, before, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { join, resolve } from 'node:path';
import request from 'supertest';
import { ADMIN, startApp, type TestApp } from './helpers/app.mts';

const require = createRequire(import.meta.url);
const DIST = resolve(import.meta.dirname, '../../dist');
const { deriveAccountKey, sealSecret } = require(join(DIST, 'ctrader/account-secrets.js'));

const RECORD = '64b0000000000000000000c1';
const OLD = { access: 'old-access-token-AAAA1111', refresh: 'old-refresh-token-BBBB2222' };
const NEW = { access: 'new-access-token-CCCC3333', refresh: 'new-refresh-token-DDDD4444' };

let t: TestApp;
before(async () => {
    t = await startApp(
        { APP_ID: '10001_serverAppClientId0077', APP_SECRET: 'server-app-secret-IIII9999' },
        async ({ uri }) => {
            const mongoose = require('mongoose');
            const conn = await mongoose.createConnection(uri).asPromise();
            // sealed as another API_KEY would have sealed them: this server cannot open them
            const key = deriveAccountKey('the-api-key-before-it-was-replaced-0123456789');
            const _id = new mongoose.Types.ObjectId(RECORD);
            await conn.db.collection('ctrader_accounts').insertOne({
                _id,
                label: 'Second demo',
                mode: 'DEMO',
                accountId: 777,
                tokens: 'own',
                accessTokenSealed: sealSecret(OLD.access, key, `${RECORD}:access`),
                refreshTokenSealed: sealSecret(OLD.refresh, key, `${RECORD}:refresh`),
                createdAt: new Date(),
                updatedAt: new Date(),
            });
            await conn.db.collection('ctrader_account_selection').insertOne({ _id: 'active', account: _id });
            await conn.close();
        },
    );
});
after(async () => {
    await t.close();
});

async function admin() {
    const agent = request.agent(t.server);
    const res = await agent.post('/api/auth/login').send(ADMIN).expect(200);
    return { agent, csrf: res.body.csrfToken as string };
}

describe('a start with a selected account whose tokens cannot be read', () => {
    it('does not sign in, and says why and what to do in the status, on the list and in the System log', async () => {
        const a = await admin();
        const ctrader = t.get<Record<string, any>>('ctrader/ctrader.service.js#CtraderService');
        assert.equal(ctrader.isAuthorized, false);
        assert.match(
            String(ctrader.signInHeld),
            /the tokens saved with the cTrader account "Second demo" cannot be read/,
        );

        const status = (await a.agent.get('/api/dashboard/status').expect(200)).body;
        const steps = status.account.steps as string[];
        assert.equal(steps.length, 4);
        assert.match(steps[0], /^Settings, cTrader account: press "Change" on "Second demo"\.$/);
        assert.match(steps[1], /^Enter its access token and refresh token again\. Press "Save changes"\.$/);
        assert.match(steps[2], /^Restart the service \(Coolify/);
        assert.match(steps[3], /^Bot page: press Start/);
        assert.equal(status.account.label, 'Second demo', 'never the account of the environment instead');

        const list = (await a.agent.get('/api/ctrader-accounts').expect(200)).body;
        assert.deepEqual(list.signIn.steps, steps);
        assert.equal(list.restartRequired, false);
        assert.equal(list.accounts[0].readable, false);

        const feed = (await a.agent.get('/api/dashboard/activity?after=0').expect(200)).body.entries as Array<{
            level: string;
            message: string;
        }>;
        const line = feed.find((e) => e.message.startsWith('The service is not signing in to cTrader'))!;
        assert.equal(line.level, 'error');
        assert.match(
            line.message,
            /What to do: 1\. Settings, cTrader account: press "Change" on "Second demo"\. 2\. Enter its access token/,
        );
        for (const text of [JSON.stringify(status), JSON.stringify(list), line.message]) {
            for (const secret of [...Object.values(OLD), 'the-api-key-before']) assert.ok(!text.includes(secret));
        }
    });

    it('is mended in place: new tokens are saved, and the answer says to restart and to start the loop', async () => {
        const a = await admin();
        const res = await a.agent
            .patch(`/api/ctrader-accounts/${RECORD}`)
            .set('x-csrf-token', a.csrf)
            .send({ accessToken: NEW.access, refreshToken: NEW.refresh })
            .expect(200);
        assert.equal(res.body.readable, true);
        assert.deepEqual(res.body.accessToken, { set: true, last4: '3333' });
        assert.equal(res.body.next.length, 2);
        assert.match(String(res.body.next[0]), /^Restart the service/);
        assert.match(String(res.body.next[1]), /^Bot page: press Start/);
        // this process still does not sign in: the selection is read again at the restart
        const ctrader = t.get<Record<string, any>>('ctrader/ctrader.service.js#CtraderService');
        assert.match(String(ctrader.signInHeld), /cannot be read/);
        assert.ok(!JSON.stringify(res.body).includes(NEW.access));
    });

    it('or left: the account of the environment can be selected, with the steps that remain', async () => {
        const a = await admin();
        const res = await a.agent
            .post('/api/ctrader-accounts/activate')
            .set('x-csrf-token', a.csrf)
            .send({ target: 'environment' })
            .expect(200);
        assert.equal(res.body.selected, 'environment');
        assert.equal(res.body.restartRequired, true);
        assert.match(String(res.body.next[0]), /^Restart the service/);
        assert.match(String(res.body.pendingSteps[1]), /check that "Server environment" \(DEMO\) says "in use"/);
    });
});
