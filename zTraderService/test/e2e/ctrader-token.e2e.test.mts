/**
 * The cTrader token service inside the real application (test/ctrader-token.test.js covers its rules
 * one by one, outside Nest):
 *
 *  - the token is read from the store next to GOLD_SETTINGS_FILE, and the cTrader socket and the
 *    account balance use that one instance
 *  - a renewal and a failed renewal reach Telegram through the event, with no module cycle
 *  - under NODE_ENV=test the real token endpoint is never called
 *
 * No network: the global fetch throws here, and the exchange is replaced where a renewal is wanted.
 */
import { after, before, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { startApp, type TestApp } from './helpers/app.mts';

let fetchCalls = 0;
globalThis.fetch = () => {
    fetchCalls++;
    throw new Error('network is off in this suite');
};

const dir = mkdtempSync(join(tmpdir(), 'zt-token-e2e-'));
const store = join(dir, 'ctrader-token.json');
const STORED = { access: 'stored-access-0001', refresh: 'stored-refresh-0002' };
const RENEWED = { access: 'renewed-access-0003', refresh: 'renewed-refresh-0004' };
const SECRET = 'app-secret-0005';
const DAY = 86_400_000;

// a pair renewed 28 days ago: two days left, so the timer's check wants to renew it
writeFileSync(
    store,
    JSON.stringify({
        accessToken: STORED.access,
        refreshToken: STORED.refresh,
        expiresAt: new Date(Date.now() + 2 * DAY).toISOString(),
        refreshedAt: new Date(Date.now() - 28 * DAY).toISOString(),
    }),
    { mode: 0o600 },
);

let t: TestApp;
const sent: string[] = [];
before(async () => {
    t = await startApp({
        GOLD_SETTINGS_FILE: join(dir, 'runtime-settings.json'),
        APP_ID: 'app-id',
        APP_SECRET: SECRET,
        ACCESS_TOKEN: 'environment-access-0006',
        REFRESH_TOKEN: 'environment-refresh-0007',
    });
    // what would go to the chat (there is no bot token in the tests, so nothing would be sent anyway)
    t.get<any>('telegram/telegram.service.js#TelegramService').sendMessage = (text: string) => {
        sent.push(text);
        return Promise.resolve();
    };
});
after(async () => {
    await t.close();
    rmSync(dir, { recursive: true, force: true });
});

const tokens = () => t.get<any>('ctrader/ctrader-token.service.js#CtraderTokenService');
const until = async (done: () => boolean, what: string) => {
    for (let i = 0; i < 100 && !done(); i++) await new Promise((r) => setTimeout(r, 10));
    assert.ok(done(), `timed out waiting for ${what}`);
};

describe('the cTrader token in the running application', () => {
    it('comes from the store on the data volume, and every user of it shares the one service', () => {
        assert.equal(tokens().accessToken, STORED.access);
        assert.equal(tokens().status().source, 'store');
        assert.equal(t.get<any>('ctrader/ctrader.service.js#CtraderService').tokens, tokens());
        assert.equal(t.get<any>('account/account.service.js#AccountService').tokens, tokens());
    });

    it('never calls the real endpoint under NODE_ENV=test, and the failure reaches Telegram', async () => {
        const before = readFileSync(store);
        assert.equal(await tokens().check(), false);
        assert.equal(fetchCalls, 0);
        assert.ok(readFileSync(store).equals(before), 'the store was rewritten');
        await until(() => sent.length === 1, 'the Telegram warning');
        assert.match(sent[0], /could not be renewed: the token endpoint is never called under NODE_ENV=test/);
        assert.match(sent[0], /The current token still works until .* When it expires the sign-in stops/);
    });

    it('a renewal is saved to the store (0600), used by the socket, and reported without a token', async () => {
        const asked: URLSearchParams[] = [];
        tokens().http = (_url: string, init: { body: string }) => {
            asked.push(new URLSearchParams(init.body));
            return Promise.resolve({
                status: 200,
                text: () =>
                    Promise.resolve(
                        JSON.stringify({
                            accessToken: RENEWED.access,
                            refreshToken: RENEWED.refresh,
                            expiresIn: 2628000,
                        }),
                    ),
            });
        };
        const realNow = tokens().now;
        tokens().now = () => Date.now() + 11 * 60_000; // past the ten minutes since the attempt above
        try {
            assert.equal(await tokens().check(), true);
        } finally {
            tokens().now = realNow;
        }
        assert.equal(asked.length, 1);
        assert.equal(asked[0].get('refresh_token'), STORED.refresh);
        assert.equal(asked[0].get('client_id'), 'app-id');

        const saved = JSON.parse(readFileSync(store, 'utf8')) as Record<string, string>;
        assert.equal(saved.accessToken, RENEWED.access);
        assert.equal(saved.refreshToken, RENEWED.refresh);
        assert.equal(statSync(store).mode & 0o777, 0o600);
        // the socket's next sign-in takes the token from the same service
        assert.equal(t.get<any>('ctrader/ctrader.service.js#CtraderService').tokens.accessToken, RENEWED.access);

        await until(() => sent.length === 2, 'the Telegram message');
        assert.match(sent[1], /^cTrader access token renewed \(the old one was close to its expiry\), valid until /);
        for (const text of sent) {
            for (const secret of [STORED.access, STORED.refresh, RENEWED.access, RENEWED.refresh, SECRET]) {
                assert.ok(!text.includes(secret), text);
            }
        }
        assert.equal(fetchCalls, 0);
    });
});
