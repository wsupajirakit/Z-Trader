/**
 * Backend pieces of the terminal UI: the per-request CSP style nonce templated into index.html,
 * the account summary, risk profiles (built-in + saved, apply through the validated settings path,
 * "modified" tracking, audit) and the AI decision settings (mode, model, strictness veto).
 */
import { after, afterEach, before, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import request from 'supertest';
import { ADMIN, startApp, type TestApp } from './helpers/app.mts';

const require = createRequire(import.meta.url);
const DIST = resolve(import.meta.dirname, '../../dist');
const webDir = mkdtempSync(join(tmpdir(), 'zt-web-'));
mkdirSync(join(webDir, 'assets'));
writeFileSync(
    join(webDir, 'index.html'),
    '<!doctype html><html><head><meta property="csp-nonce" nonce="__CSP_NONCE__"><meta name="app-version" content="__APP_VERSION__"><meta name="app-commit" content="__APP_COMMIT__"><meta name="app-built" content="__APP_BUILT__"><script type="module" nonce="__CSP_NONCE__" src="/assets/app.js"></script></head><body></body></html>',
);

let t: TestApp;
before(async () => {
    t = await startApp({ WEB_DIST_DIR: webDir });
});
after(async () => {
    await t.close();
    rmSync(webDir, { recursive: true, force: true });
});

type Agent = ReturnType<typeof request.agent>;
async function admin(): Promise<{ agent: Agent; csrf: string }> {
    const agent = request.agent(t.server);
    const res = await agent.post('/api/auth/login').send(ADMIN).expect(200);
    return { agent, csrf: res.body.csrfToken as string };
}

const automate = () => t.get<any>('gold/gold-automate.service.js#GoldAutomateService');
const account = () => t.get<any>('account/account.service.js#AccountService');
const auditList = async () =>
    (await t.get<any>('audit/audit.service.js#AuditService').list(50)).items as Array<Record<string, any>>;

const restores: Array<() => void> = [];
function patch<T extends object, K extends keyof T>(obj: T, key: K, value: T[K]) {
    const had = Object.prototype.hasOwnProperty.call(obj, key);
    const old = obj[key];
    obj[key] = value;
    restores.push(() => {
        if (had) obj[key] = old;
        else delete obj[key];
    });
}
afterEach(() => {
    while (restores.length) restores.pop()!();
    automate().overrides.clear();
});

describe('CSP style nonce', () => {
    it('index.html carries this response nonce, matching the CSP header, fresh per request', async () => {
        const nonceOf = async () => {
            const res = await request(t.server).get('/').set('Accept', 'text/html').expect(200);
            const csp = String(res.headers['content-security-policy']);
            const fromHeader = /style-src 'self' 'nonce-([^']+)'/.exec(csp)?.[1];
            const fromHtml = /property="csp-nonce" nonce="([^"]+)"/.exec(res.text)?.[1];
            assert.ok(fromHeader, `style-src must carry a nonce: ${csp}`);
            assert.equal(fromHtml, fromHeader);
            assert.ok(!res.text.includes('__CSP_NONCE__'), 'placeholder must be replaced everywhere');
            assert.match(csp, /script-src 'self'(;|$)/, 'scripts stay origin-only');
            return fromHeader;
        };
        const a = await nonceOf();
        const b = await nonceOf();
        assert.notEqual(a, b);
    });
});

describe('build version', () => {
    const pkg = require(resolve(import.meta.dirname, '../../package.json')) as { version: string };

    it('is stamped into index.html, so the sign-in page can show it without a session', async () => {
        const res = await request(t.server).get('/login').set('Accept', 'text/html').expect(200);
        assert.equal(/name="app-version" content="([^"]*)"/.exec(res.text)?.[1], pkg.version);
        const commit = /name="app-commit" content="([^"]*)"/.exec(res.text)?.[1];
        assert.match(String(commit), /^([0-9a-f]{7}(-dirty)?)?$/, 'a short commit, or empty when unknown');
        const built = /name="app-built" content="([^"]*)"/.exec(res.text)?.[1];
        assert.ok(built && !Number.isNaN(Date.parse(built)), `build time must be a date: ${built}`);
        assert.ok(!res.text.includes('__APP_'), 'every placeholder is replaced');
    });

    it('the status answer reports the same build to a signed-in user, and nothing to anyone else', async () => {
        await request(t.server).get('/api/dashboard/status').expect(401);
        const { agent } = await admin();
        const res = await agent.get('/api/dashboard/status').expect(200);
        assert.equal(res.body.app.version, pkg.version);
        assert.ok(String(res.body.app.label).startsWith(`v${pkg.version}`));
        assert.ok(!Number.isNaN(Date.parse(res.body.app.started_at)));
        const html = (await request(t.server).get('/').set('Accept', 'text/html').expect(200)).text;
        assert.equal(/name="app-commit" content="([^"]*)"/.exec(html)?.[1], res.body.app.commit ?? '');
    });

    it('APP_COMMIT from the image wins and is shortened; anything that is not a plain id is dropped', () => {
        const fresh = (commit: string | undefined) => {
            const path = require.resolve(join(DIST, 'common/build-info.js'));
            delete require.cache[path];
            const old = process.env.APP_COMMIT;
            if (commit === undefined) delete process.env.APP_COMMIT;
            else process.env.APP_COMMIT = commit;
            try {
                return (require(path) as { buildInfo(): { commit: string | null; label: string } }).buildInfo();
            } finally {
                if (old === undefined) delete process.env.APP_COMMIT;
                else process.env.APP_COMMIT = old;
                delete require.cache[path];
            }
        };
        const full = fresh('0123456789ABCDEF0123456789abcdef01234567');
        assert.equal(full.commit, '0123456');
        assert.equal(full.label, `v${pkg.version} · 0123456`);
        assert.equal(fresh('"><script>alert(1)</script>').commit, null);
        assert.equal(fresh('release-7').commit, 'release-7');
    });

    it('stamped values are escaped', () => {
        const mod = require(join(DIST, 'common/build-info.js')) as {
            stampBuild: (html: string, info: object) => string;
        };
        const out = mod.stampBuild('<meta content="__APP_VERSION__"><meta content="__APP_COMMIT__">', {
            version: '1"><b>',
            commit: null,
            built_at: null,
        });
        assert.equal(out, '<meta content="1&#34;&#62;&#60;b&#62;"><meta content="">');
    });
});

describe('GET /api/dashboard/account', () => {
    it('needs a session', async () => {
        await request(t.server).get('/api/dashboard/account').expect(401);
    });
    it('reports unavailable while cTrader is not connected', async () => {
        const { agent } = await admin();
        const res = await agent.get('/api/dashboard/account').expect(200);
        assert.equal(res.body.available, false);
        assert.equal(res.body.balance, null);
        assert.match(res.body.error, /not authorized/);
    });
});

describe('risk profiles', () => {
    before(async () => {
        await t.resetData();
    });

    it('lists the built-ins; % profiles cannot resolve without a balance', async () => {
        const { agent } = await admin();
        const res = await agent.get('/api/risk-profiles').expect(200);
        const names = res.body.profiles.filter((p: any) => p.builtIn).map((p: any) => p.name);
        assert.deepEqual(names, [
            'Conservative',
            'Balanced',
            'Aggressive',
            'Port $50',
            'Port $50 · high risk',
            'Port $50 · high risk · 3 at a time',
            'Port $50 · high risk · 3 at a time · $30 a trade',
            'Port $100',
            'Port $100 · high risk',
            'Port $100 · high risk · 3 at a time',
            'Port $100 · high risk · 3 at a time · $50 a trade',
            'Strategy test · $50',
            'Strategy test · $100',
            'Strategy test · $150',
            'Micro account',
        ]);
        const byName = Object.fromEntries(res.body.profiles.map((p: any) => [p.name, p]));
        assert.equal(byName['Balanced'].resolved, null);
        assert.equal(byName['Micro account'].resolved.risk_usd_per_trade, 10);
        assert.equal(res.body.active, null);
    });

    it('a small-account profile sets its limits, floor and selection, and never starts the loop', async () => {
        const op = await admin();
        const res = await op.agent
            .post('/api/risk-profiles/builtin:port50/apply')
            .set('x-csrf-token', op.csrf)
            .expect(201);
        assert.deepEqual(res.body.strategy, { modes: ['intraday'], instruments: ['EURUSD', 'GBPUSD', 'USDJPY'] });
        assert.equal(res.body.applied.min_balance_usd, 10);
        const s = (await op.agent.get('/api/dashboard/settings').expect(200)).body;
        assert.equal(s.risk_usd_per_trade, 2);
        assert.equal(s.min_balance_usd, 10);
        assert.deepEqual(s.risk_profile, { id: 'builtin:port50', name: 'Port $50', modified: false, changed: [] });
        const st = (await op.agent.get('/api/dashboard/status').expect(200)).body;
        assert.equal(st.enabled, false, 'applying a profile never starts the loop');
        assert.deepEqual(st.modes, ['intraday']);
        assert.deepEqual(st.enabled_instruments, ['EURUSD', 'GBPUSD', 'USDJPY']);

        // under a running loop the profile is refused whole: neither limits nor selection change
        await op.agent
            .post('/api/dashboard/automate')
            .set('x-csrf-token', op.csrf)
            .send({ enabled: true, modes: ['swing'], instruments: ['EURUSD'] })
            .expect(201);
        const refused = await op.agent
            .post('/api/risk-profiles/builtin:port100-high/apply')
            .set('x-csrf-token', op.csrf)
            .expect(409);
        assert.match(refused.body.message, /Stop the loop first/);
        const s2 = (await op.agent.get('/api/dashboard/settings').expect(200)).body;
        assert.equal(s2.risk_usd_per_trade, 2);
        await op.agent
            .post('/api/dashboard/automate')
            .set('x-csrf-token', op.csrf)
            .send({ enabled: false })
            .expect(201);
        // a profile without a floor clears the floor
        await op.agent.post('/api/risk-profiles/builtin:micro/apply').set('x-csrf-token', op.csrf).expect(201);
        assert.equal((await op.agent.get('/api/dashboard/settings').expect(200)).body.min_balance_usd, 0);
    });

    it('intraday sessions: picked with Start, shown in the status and the schedule, reset by a profile strategy', async () => {
        const op = await admin();
        const st0 = (await op.agent.get('/api/dashboard/status').expect(200)).body;
        assert.deepEqual(st0.intraday_sessions, ['london'], 'London open alone unless others are picked');
        assert.equal(st0.intraday_session_options.length, 8);
        // an unknown session is refused by the request shape
        await op.agent
            .post('/api/dashboard/automate')
            .set('x-csrf-token', op.csrf)
            .send({ enabled: true, modes: ['intraday'], instruments: ['EURUSD'], sessions: ['london', 'lunch'] })
            .expect(400);
        const started = await op.agent
            .post('/api/dashboard/automate')
            .set('x-csrf-token', op.csrf)
            .send({
                enabled: true,
                modes: ['intraday'],
                instruments: ['EURUSD'],
                sessions: ['New-York-Open', 'london'],
            })
            .expect(201);
        assert.deepEqual(started.body.intraday_sessions, ['london', 'new-york-open']);
        const eur = (await op.agent.get('/api/dashboard/trade-windows').expect(200)).body.instruments.find(
            (i: { key: string }) => i.key === 'EURUSD',
        );
        assert.deepEqual(eur.session.intraday_sessions, [
            { key: 'london', name: 'London open', from: 150, to: 420 },
            { key: 'new-york-open', name: 'New York open', from: 550, to: 720 },
        ]);
        assert.deepEqual(
            eur.session.intraday,
            [150, 420],
            'the London-open hours of the instrument are still reported',
        );
        // a profile that carries a strategy is refused while other sessions run, although its modes match
        await op.agent
            .post('/api/dashboard/automate')
            .set('x-csrf-token', op.csrf)
            .send({ enabled: true, modes: ['intraday'], instruments: ['EURUSD', 'GBPUSD', 'USDJPY'] })
            .expect(201);
        const refused = await op.agent
            .post('/api/risk-profiles/builtin:port50/apply')
            .set('x-csrf-token', op.csrf)
            .expect(409);
        assert.match(refused.body.message, /intraday sessions/);
        // stopped, the selection stays; the profile then sets London open again
        const stopped = await op.agent
            .post('/api/dashboard/automate')
            .set('x-csrf-token', op.csrf)
            .send({ enabled: false })
            .expect(201);
        assert.deepEqual(stopped.body.intraday_sessions, ['london', 'new-york-open']);
        assert.equal(
            automate().overrides.get('GOLD_INTRADAY_SESSIONS'),
            'london,new-york-open',
            'kept across a restart',
        );
        await op.agent.post('/api/risk-profiles/builtin:port50/apply').set('x-csrf-token', op.csrf).expect(201);
        const st = (await op.agent.get('/api/dashboard/status').expect(200)).body;
        assert.deepEqual(st.intraday_sessions, ['london']);
        assert.equal(st.enabled, false);
    });

    it('apply goes through the validated settings path, persists the marker and audits', async () => {
        const op = await admin();
        const res = await op.agent
            .post('/api/risk-profiles/builtin:micro/apply')
            .set('x-csrf-token', op.csrf)
            .expect(201);
        assert.equal(res.body.applied.daily_max_loss_usd, 30);
        const s = (await op.agent.get('/api/dashboard/settings').expect(200)).body;
        assert.equal(s.risk_usd_per_trade, 10);
        assert.equal(s.max_open_positions, 1);
        assert.equal(s.max_lot_by_instrument.XAUUSD, 0.01);
        assert.deepEqual(s.risk_profile, { id: 'builtin:micro', name: 'Micro account', modified: false, changed: [] });
        assert.ok(automate().overrides.has('GOLD_RISK_PROFILE'));
        const audit = await auditList();
        assert.ok(audit.some((e) => e.action === 'risk_profile.apply' && e.target === 'builtin:micro' && e.success));

        // a hand edit afterwards marks the profile as modified
        await op.agent
            .post('/api/dashboard/settings')
            .set('x-csrf-token', op.csrf)
            .send({ risk_usd_per_trade: 20 })
            .expect(201);
        const s2 = (await op.agent.get('/api/dashboard/settings').expect(200)).body;
        assert.equal(s2.risk_profile.modified, true);
        assert.deepEqual(s2.risk_profile.changed, ['risk_usd_per_trade']);
    });

    it('a % profile needs the balance; with it the USD values follow the balance', async () => {
        const op = await admin();
        const refused = await op.agent
            .post('/api/risk-profiles/builtin:conservative/apply')
            .set('x-csrf-token', op.csrf)
            .expect(400);
        assert.match(refused.body.message, /balance is not available/);

        patch(account(), 'summary', () => Promise.resolve({ available: true, balance: 10_000, currency: 'USD' }));
        await op.agent.post('/api/risk-profiles/builtin:conservative/apply').set('x-csrf-token', op.csrf).expect(201);
        const s = (await op.agent.get('/api/dashboard/settings').expect(200)).body;
        assert.equal(s.risk_usd_per_trade, 50);
        assert.equal(s.daily_max_loss_usd, 200);
        assert.equal(s.min_confidence, 8);
        // the profile carries the rest of the set-up too: the near swing target, and the AI check —
        // which this service cannot run (no key), so the profile applies with the AI off and says so
        assert.equal(s.rules.exit.swing, '0.5:2');
        assert.equal(s.ai_mode, 'off');
        assert.equal(s.risk_profile.modified, false);
        const again = await op.agent
            .post('/api/risk-profiles/builtin:conservative/apply')
            .set('x-csrf-token', op.csrf)
            .expect(201);
        assert.match(again.body.notes[0], /GEMINI_API_KEY is not set: applied with the AI off/);
        assert.equal(again.body.applied.ai_mode, 'off');
        const st = (await op.agent.get('/api/dashboard/status').expect(200)).body;
        assert.deepEqual(st.modes, ['swing', 'position']);
    });

    it('saved profiles: create, duplicate names refused, bad values refused, update, apply, delete', async () => {
        const op = await admin();
        const values = {
            risk_per_trade: { unit: 'usd', value: 25 },
            daily_max_loss: { unit: 'usd', value: 100 },
            max_open_positions: 2,
            max_open_positions_total: 4,
            min_confidence: 7,
            loss_cooldown_bars: 2,
            scalp_max_per_day: 6,
            max_lot: { EURUSD: 0.5 },
        };
        const created = await op.agent
            .post('/api/risk-profiles')
            .set('x-csrf-token', op.csrf)
            .send({ name: 'Night desk', description: 'quiet hours', values })
            .expect(201);
        assert.equal(created.body.builtIn, false);
        assert.equal(created.body.resolved.max_lot_eurusd, 0.5);

        await op.agent
            .post('/api/risk-profiles')
            .set('x-csrf-token', op.csrf)
            .send({ name: 'Night desk', values })
            .expect(409);
        await op.agent
            .post('/api/risk-profiles')
            .set('x-csrf-token', op.csrf)
            .send({ name: 'balanced', values })
            .expect(409);
        const bad = await op.agent
            .post('/api/risk-profiles')
            .set('x-csrf-token', op.csrf)
            .send({ name: 'Bad', values: { ...values, min_confidence: 9 } })
            .expect(400);
        assert.match(bad.body.message, /min_confidence/);
        await op.agent.post('/api/risk-profiles').send({ name: 'No csrf', values }).expect(403);

        const id = created.body.id as string;
        await op.agent
            .patch(`/api/risk-profiles/${id}`)
            .set('x-csrf-token', op.csrf)
            .send({ values: { ...values, risk_per_trade: { unit: 'usd', value: 30 } } })
            .expect(200);
        await op.agent.post(`/api/risk-profiles/${id}/apply`).set('x-csrf-token', op.csrf).expect(201);
        const s = (await op.agent.get('/api/dashboard/settings').expect(200)).body;
        assert.equal(s.risk_usd_per_trade, 30);
        assert.equal(s.risk_profile.name, 'Night desk');

        await op.agent.delete('/api/risk-profiles/builtin:balanced').set('x-csrf-token', op.csrf).expect(400);
        await op.agent.delete(`/api/risk-profiles/${id}`).set('x-csrf-token', op.csrf).expect(200);
        await op.agent.post(`/api/risk-profiles/${id}/apply`).set('x-csrf-token', op.csrf).expect(404);
    });
});

describe('round context (backtest record)', () => {
    it('every round archives the configuration it ran under, without credentials', async () => {
        const op = await admin();
        await op.agent.post('/api/risk-profiles/builtin:micro/apply').set('x-csrf-token', op.csrf).expect(201);
        await op.agent
            .post('/api/dashboard/settings')
            .set('x-csrf-token', op.csrf)
            .send({ ai_strictness: 'strict' })
            .expect(201);
        // no broker here: the round stops at the first guard, but it is still archived with its context
        await op.agent.post('/api/dashboard/analyze').set('x-csrf-token', op.csrf).send({ mode: 'swing' }).expect(201);
        const list = (await op.agent.get('/api/dashboard/archive?limit=1').expect(200)).body as Array<{ file: string }>;
        const [mode, file] = list[0].file.split('/');
        const round = (await op.agent.get(`/api/dashboard/archive/${mode}/${file}`).expect(200)).body;
        const ctx = round.context;
        assert.equal(ctx.schema, 1);
        assert.match(ctx.config_hash, /^[0-9a-f]{12}$/);
        assert.equal(ctx.config.risk_profile.name, 'Micro account');
        assert.equal(ctx.config.risk.risk_usd_per_trade, 10);
        assert.equal(ctx.config.ai.strictness, 'strict');
        assert.equal(ctx.config.mode.name, 'swing');
        assert.equal(ctx.config.account_mode, 'DEMO');
        assert.ok(ctx.config.overrides.GOLD_RISK_PROFILE);
        assert.doesNotMatch(JSON.stringify(round), /API_KEY|ACCESS_TOKEN|APP_SECRET|test-api-key/);
    });
});

describe('AI decision settings', () => {
    it('modes and models are refused when the provider key is missing', async () => {
        const op = await admin();
        const noGemini = await op.agent
            .post('/api/dashboard/settings')
            .set('x-csrf-token', op.csrf)
            .send({ ai_mode: 'ai_only' })
            .expect(400);
        assert.match(noGemini.body.message, /GEMINI_API_KEY/);
        const noClaude = await op.agent
            .post('/api/dashboard/settings')
            .set('x-csrf-token', op.csrf)
            .send({ ai_model: 'claude-opus-5-5' })
            .expect(400);
        assert.match(noClaude.body.message, /ANTHROPIC_API_KEY/);
        await op.agent
            .post('/api/dashboard/settings')
            .set('x-csrf-token', op.csrf)
            .send({ ai_mode: 'turbo' })
            .expect(400);
    });

    it('strictness is stored and reported, unknown levels refused', async () => {
        const op = await admin();
        await op.agent
            .post('/api/dashboard/settings')
            .set('x-csrf-token', op.csrf)
            .send({ ai_strictness: 'very_strict' })
            .expect(201);
        const s = (await op.agent.get('/api/dashboard/settings').expect(200)).body;
        assert.equal(s.ai_strictness, 'very_strict');
        assert.equal(s.ai_strictness_min_confidence, 7);
        assert.equal(s.engine, 'ta');
        await op.agent
            .post('/api/dashboard/settings')
            .set('x-csrf-token', op.csrf)
            .send({ ai_strictness: 'lax' })
            .expect(400);
    });

    it('strictness vetoes an AI confirmation below its threshold; normal keeps the old behaviour', () => {
        const { INSTRUMENTS } = require(join(DIST, 'gold/domain/instruments.js'));
        const svc = automate();
        const ta = {
            order_type: 'BUY_LIMIT',
            entry: 4000,
            sl: 3990,
            tp1: 4020,
            tp2: null,
            rr_tp1: 2,
            confidence: 7,
            size: 'full',
            valid_until_utc: null,
            invalidation: '',
            playbook_ref: 'P1',
            reason: 'ta setup',
            analysis_summary: '',
        };
        const ai = {
            verdict: 'CONFIRM',
            entry: null,
            sl: null,
            tp1: null,
            tp2: null,
            size: 'full',
            confidence: 5,
            key_levels: '',
            reason: 'ok',
            risk_note: '',
        };
        const normal = svc.applyAssist(ta, ai, 1.5, INSTRUMENTS.XAUUSD);
        assert.equal(normal.order_type, 'BUY_LIMIT');
        assert.equal(normal.confidence, 5, 'AI may still lower the confidence');
        svc.overrides.set('GOLD_AI_STRICTNESS', 'strict');
        const strict = svc.applyAssist(ta, ai, 1.5, INSTRUMENTS.XAUUSD);
        assert.equal(strict.order_type, 'NO_TRADE');
        assert.match(strict.reason, /below the strict strictness threshold 6/);
    });

    it('the model list reports keys and providers', async () => {
        const { agent } = await admin();
        const res = await agent.get('/api/dashboard/ai/models').expect(200);
        assert.equal(res.body.has_gemini_key, false);
        assert.equal(res.body.has_claude_key, false);
        assert.deepEqual(res.body.models, []);
    });
});

// last in the file: it leaves the settings of a profile without limits behind
describe('strategy tests and the reasons of a trade', () => {
    before(async () => {
        await t.resetData();
    });

    it('a strategy test takes every account limit off, and the settings accept "no cap" per instrument', async () => {
        const op = await admin();
        const res = await op.agent
            .post('/api/risk-profiles/builtin:test50/apply')
            .set('x-csrf-token', op.csrf)
            .expect(201);
        assert.deepEqual(res.body.strategy, {
            modes: ['intraday'],
            instruments: ['XAUUSD', 'EURUSD', 'GBPUSD', 'USDJPY'],
        });
        const s = (await op.agent.get('/api/dashboard/settings').expect(200)).body;
        assert.equal(s.risk_usd_per_trade, 12);
        assert.equal(s.max_open_positions, 0, 'no cap per instrument');
        assert.equal(s.max_open_positions_total, 0, 'no cap in total');
        assert.equal(s.daily_max_loss_usd, 0, 'no daily stop');
        assert.equal(s.min_balance_usd, 0, 'no floor');
        assert.equal(s.loss_cooldown_bars, 0, 'no pause after a loss');
        // by hand as well: 0 is accepted, below it is not
        await op.agent
            .post('/api/dashboard/settings')
            .set('x-csrf-token', op.csrf)
            .send({ max_open_positions: 0 })
            .expect(201);
        await op.agent
            .post('/api/dashboard/settings')
            .set('x-csrf-token', op.csrf)
            .send({ max_open_positions: -1 })
            .expect(400);
    });

    it('why a trade was opened: a position the bot has no order for says so; the id must be a number', async () => {
        const op = await admin();
        const res = await op.agent.get('/api/dashboard/trades/987654321/why').expect(200);
        assert.equal(res.body.recorded, false);
        assert.equal(res.body.decided.reason, null);
        await op.agent.get('/api/dashboard/trades/abc/why').expect(400);
        // the trade list carries the short reason field for every row
        const list = (await op.agent.get('/api/dashboard/trades').expect(200)).body;
        for (const row of list.trades) assert.ok('why' in row);
        // a range of opening times is two numbers of milliseconds; the totals are of the range
        const none = (await op.agent.get('/api/dashboard/trades?from=1&to=2').expect(200)).body;
        assert.deepEqual(none.trades, []);
        assert.deepEqual(none.summary, { open: 0, closed: 0, wins: 0, net_usd: 0, gross_usd: 0 });
        await op.agent.get('/api/dashboard/trades?from=yesterday').expect(400);
    });

    it('the trade log can ask for the waiting orders that were cancelled before they filled, and for the reasons of one', async () => {
        const op = await admin();
        // not asked for: no such field; asked for: a list (empty here) and its count
        const plain = (await op.agent.get('/api/dashboard/trades').expect(200)).body;
        assert.equal('cancelled' in plain, false);
        assert.equal('cancelled' in plain.summary, false);
        const all = (await op.agent.get('/api/dashboard/trades?status=all&cancelled=1').expect(200)).body;
        assert.deepEqual(all.cancelled, []);
        assert.equal(all.summary.cancelled, 0);
        await op.agent.get('/api/dashboard/trades?cancelled=yes').expect(400);
        // an order the bot has no record of says so; anything that is not an order id is refused
        const why = (await op.agent.get('/api/dashboard/orders/gold-swing-nobody/why').expect(200)).body;
        assert.equal(why.recorded, false);
        assert.deepEqual(why.reviews, []);
        await op.agent.get('/api/dashboard/orders/%7B%22%24ne%22%3Anull%7D/why').expect(400);
        await op.agent.get(`/api/dashboard/orders/${'a'.repeat(81)}/why`).expect(400);
    });

    it('the trade review: enabled or disabled, and with or without the AI (without by default)', async () => {
        const op = await admin();
        const read = async () => (await op.agent.get('/api/dashboard/settings').expect(200)).body.trade_review;
        const save = (body: Record<string, unknown>) =>
            op.agent.post('/api/dashboard/settings').set('x-csrf-token', op.csrf).send(body);
        const start = await read();
        try {
            await save({ trade_review: 'act', trade_review_ai: false }).expect(201);
            assert.deepEqual({ mode: (await read()).mode, ai: (await read()).ai }, { mode: 'act', ai: false });
            const on = (await save({ trade_review_ai: true }).expect(201)).body;
            assert.equal(on.trade_review.ai, true);
            assert.equal((await read()).ai, true);
            await save({ trade_review_ai: 'sometimes' }).expect(400);
            assert.equal((await read()).ai, true, 'a value that cannot be read changes nothing');
            await save({ trade_review: 'off' }).expect(201);
            assert.equal((await read()).mode, 'off');
            assert.equal(
                (await read()).ai,
                true,
                'disabling the review keeps the AI mode for when it is enabled again',
            );
        } finally {
            await save({ trade_review: start.mode, trade_review_ai: start.ai }).expect(201);
        }
    });

    it('the review limits and the window close are settings of the dashboard: saved one by one, refused whole when one cannot be read', async () => {
        const op = await admin();
        const read = async () => (await op.agent.get('/api/dashboard/settings').expect(200)).body;
        const save = (body: Record<string, unknown>) =>
            op.agent.post('/api/dashboard/settings').set('x-csrf-token', op.csrf).send(body);
        const start = await read();
        const restore = {
            review_position_moments: start.review_options.position_moments,
            review_order_moments: start.review_options.order_moments,
            review_actions: start.review_options.actions,
            review_min_confidence: start.review_options.min_confidence,
            review_min_stop_gap_r: start.review_options.min_stop_gap_r,
            cancel_at_window_close: start.cancel_at_window_close,
        };
        try {
            // what the review did before these settings: everything, both answers, any confidence, 0.25R, orders kept
            await save({
                review_position_moments: 'all',
                review_order_moments: 'all',
                review_actions: 'all',
                review_min_confidence: 0,
                review_min_stop_gap_r: 0.25,
                cancel_at_window_close: [],
            }).expect(201);
            const base = await read();
            assert.equal(base.review_options.position_moments.length, 8);
            assert.equal(base.review_options.order_moments.length, 4);
            assert.deepEqual(base.review_options.actions, ['tighten', 'close']);
            assert.equal(base.review_options.min_confidence, 0);
            assert.equal(base.review_options.min_stop_gap_r, 0.25);
            assert.deepEqual(base.cancel_at_window_close, []);
            // one at a time: the others stay
            const one = (await save({ review_actions: ['tighten'] }).expect(201)).body;
            assert.deepEqual(one.review_options, { ...base.review_options, actions: ['tighten'] });
            await save({ review_min_confidence: 7, review_min_stop_gap_r: 0.75 }).expect(201);
            await save({ review_position_moments: ['gave_back', 'near_stop'], review_order_moments: [] }).expect(201);
            assert.deepEqual((await read()).review_options, {
                position_moments: ['near_stop', 'gave_back'],
                order_moments: [],
                actions: ['tighten'],
                min_confidence: 7,
                min_stop_gap_r: 0.75,
            });
            await save({ cancel_at_window_close: ['intraday'] }).expect(201);
            assert.deepEqual((await read()).cancel_at_window_close, ['intraday']);
            // a request with one value that cannot be read changes nothing at all
            const before = await read();
            await save({ review_min_confidence: 3, review_actions: ['widen'] }).expect(400);
            await save({ review_position_moments: ['near_stop', 'out_of_reach'] }).expect(400);
            await save({ review_min_stop_gap_r: 0.1 }).expect(400);
            await save({ review_min_confidence: 11 }).expect(400);
            await save({ cancel_at_window_close: ['swing'] }).expect(400);
            const after = await read();
            assert.deepEqual(after.review_options, before.review_options);
            assert.deepEqual(after.cancel_at_window_close, before.cancel_at_window_close);
            // the review itself is untouched by its limits
            assert.deepEqual(after.trade_review.mode, start.trade_review.mode);
            assert.deepEqual(after.trade_review.ai, start.trade_review.ai);
        } finally {
            await save(restore).expect(201);
        }
    });
});
