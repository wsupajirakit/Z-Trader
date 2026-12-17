/**
 * A profile is the whole set-up of the bot, not only its risk limits.
 *
 * The owner chooses one profile and expects everything to follow from it: what is traded, whether
 * the AI checks the trades, and how orders are handled (exit shape, how long a setup may wait, the
 * swap check, the clean-up of waiting orders). Before this, a profile set the limits and the
 * selection only; the AI and the order rules stayed wherever the last hand or the .env had left
 * them, so the same profile could trade differently on two machines — and the Port profiles ran
 * with a swing exit their published replay figures were never measured with. (2 Dec 2026, the same
 * evening: the owner wants the AI check — "TA → AI confirm" — on in every profile.)
 *
 *  - every built-in profile is complete, and passes the same validation as a saved one
 *  - the Port profiles keep the exits their replay ran; every profile carries the AI check the owner asked for
 *  - applying a profile sets every rule, so nothing stays behind from the one applied before
 *  - an AI check that cannot run (no key) does not stop the limits from applying
 *  - the loop comes back after a restart only where GOLD_RESUME_LOOP asks for it
 *
 * Uses dist/ (no broker, no network, no Mongo): npm run build:api && node --test test/profile-bundles.test.js
 */
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { BadRequestException } = require('@nestjs/common');

const DIST = path.join(__dirname, '..', 'dist');
const { BUILT_IN_PROFILES, parseProfileValues, resolveProfile } = require(path.join(DIST, 'risk-profiles/risk-profile-values'));
const { RiskProfilesService } = require(path.join(DIST, 'risk-profiles/risk-profiles.service'));
const { GoldAutomateService } = require(path.join(DIST, 'gold/gold-automate.service'));
const { DomainError } = require(path.join(DIST, 'gold/domain/domain-error'));
const { RULE_DEFAULTS, RULE_MODES } = require(path.join(DIST, 'gold/domain/rule-defaults'));
const { INSTRUMENTS } = require(path.join(DIST, 'gold/domain/instruments'));

const byId = (id) => BUILT_IN_PROFILES.find((p) => p.id === id);
const PORTS = ['builtin:port50', 'builtin:port50-high', 'builtin:port100', 'builtin:port100-high'];
const BASE = {
    risk_per_trade: { unit: 'usd', value: 5 },
    daily_max_loss: { unit: 'usd', value: 15 },
    max_open_positions: 1,
    max_open_positions_total: 1,
    min_confidence: 6,
    loss_cooldown_bars: 1,
    scalp_max_per_day: 1,
};
const RULE_KEYS = [
    ...RULE_MODES.flatMap((m) => [`exit_${m}`, `max_wait_min_${m}`]),
    'swap_max_cost_r',
    'scalp_flat_et',
    'cancel_stale',
    'cancel_on_stop',
];

// ---- the built-in profiles ----
test('every built-in profile is complete: what it trades, its AI, and every order rule', () => {
    for (const p of BUILT_IN_PROFILES) {
        const v = p.values;
        assert.ok(v.strategy?.modes.length && v.strategy.instruments.length, `${p.id}: a strategy`);
        assert.ok(!v.strategy.modes.includes('scalp'), `${p.id}: scalp is the one setup measured as losing`);
        assert.ok(['off', 'assist'].includes(v.ai?.mode), `${p.id}: an AI mode a profile may carry`);
        for (const m of RULE_MODES) {
            assert.ok(v.rules?.exit?.[m], `${p.id}: exit of ${m}`);
            assert.equal(typeof v.rules.max_wait_min?.[m], 'number', `${p.id}: wait cap of ${m}`);
        }
        for (const k of ['swap_max_cost_r', 'scalp_flat_et', 'cancel_stale', 'cancel_on_stop']) {
            assert.notEqual(v.rules[k], undefined, `${p.id}: ${k}`);
        }
        // a built-in passes the validation a saved profile goes through, unchanged
        assert.deepEqual(parseProfileValues(JSON.parse(JSON.stringify(v))), v, p.id);
        const body = resolveProfile(v, 10_000);
        for (const k of ['ai_mode', ...RULE_KEYS]) assert.notEqual(body[k], undefined, `${p.id} sets ${k}`);
    }
});

test('every built-in carries the AI check, and never the modes in which the AI opens trades of its own', () => {
    for (const p of BUILT_IN_PROFILES) {
        assert.equal(p.values.ai.mode, 'assist', p.id);
        assert.ok(['normal', 'strict'].includes(p.values.ai.strictness), p.id);
    }
});

test('the Port profiles keep the exits their replay ran: the rule\'s own, with every protective rule on', () => {
    for (const id of PORTS) {
        const body = resolveProfile(byId(id).values, null);
        assert.equal(body.ai_mode, 'assist', id);
        assert.equal(body.ai_strictness, 'normal', id);
        for (const m of RULE_MODES) assert.equal(body[`exit_${m}`], 'rule', `${id}: ${m}`);
        assert.equal(body.max_wait_min_swing, 720, id);
        assert.equal(body.swap_max_cost_r, 0.1, id);
        assert.equal(body.cancel_stale, 'swing,position', id);
        assert.equal(body.cancel_on_stop, true, id);
    }
});

test('the profiles for larger accounts carry the AI check and the near swing target', () => {
    const body = (id) => resolveProfile(byId(id).values, 10_000);
    assert.equal(body('builtin:conservative').ai_mode, 'assist');
    assert.equal(body('builtin:conservative').ai_strictness, 'strict');
    assert.deepEqual(byId('builtin:conservative').values.strategy.modes, ['swing', 'position'], 'the cheapest trades only');
    for (const id of ['builtin:balanced', 'builtin:aggressive']) {
        assert.equal(body(id).ai_mode, 'assist', id);
        assert.equal(body(id).ai_strictness, 'normal', id);
        assert.equal(body(id).exit_swing, '0.5:2', id);
        assert.equal(body(id).exit_intraday, 'rule', `${id}: a near target costs intraday 0.03R a trade`);
    }
});

// ---- resolving ----
test('a profile without an AI or a rules block leaves those settings alone', () => {
    const body = resolveProfile(parseProfileValues(BASE), null);
    for (const k of ['ai_mode', 'ai_strictness', ...RULE_KEYS]) assert.equal(body[k], undefined, k);
});

test('a profile with the AI off sets the mode and leaves the strictness where it is', () => {
    const body = resolveProfile(parseProfileValues({ ...BASE, ai: { mode: 'off', strictness: 'strict' } }), null);
    assert.equal(body.ai_mode, 'off');
    assert.equal(body.ai_strictness, undefined, 'no check, so nothing to be strict about');
});

test('a rules block sets every rule: the ones left out go back to their built-in value', () => {
    const body = resolveProfile(parseProfileValues({ ...BASE, rules: { exit: { swing: '0.75:2' }, cancel_stale: [] } }), null);
    assert.equal(body.exit_swing, '0.75:2');
    assert.equal(body.exit_intraday, 'rule');
    assert.equal(body.max_wait_min_swing, RULE_DEFAULTS.max_wait_min.swing);
    assert.equal(body.swap_max_cost_r, RULE_DEFAULTS.swap_max_cost_r);
    assert.equal(body.scalp_flat_et, RULE_DEFAULTS.scalp_flat_et);
    assert.equal(body.cancel_stale, 'off', 'an empty list means none');
    assert.equal(body.cancel_on_stop, true);
});

// ---- parsing a saved profile ----
test('a saved profile may carry an AI check and rules; what the bot does not know is refused', () => {
    const v = parseProfileValues({
        ...BASE,
        ai: { mode: 'Assist', strictness: 'STRICT' },
        rules: { exit: { Swing: ' 0.5:2 ', intraday: 'RULE' }, max_wait_min: { swing: 360 }, scalp_flat_et: 'OFF', cancel_stale: ['position', 'swing'], cancel_on_stop: false },
    });
    assert.deepEqual(v.ai, { mode: 'assist', strictness: 'strict' });
    assert.deepEqual(v.rules, {
        exit: { swing: '0.5:2', intraday: 'rule' },
        max_wait_min: { swing: 360 },
        scalp_flat_et: 'off',
        cancel_stale: ['swing', 'position'],
        cancel_on_stop: false,
    });
    for (const bad of [
        { ai: { mode: 'lead' } }, // never by a profile
        { ai: { mode: 'ai_only' } },
        { ai: { mode: 'assist', strictness: 'harsh' } },
        { ai: 'assist' },
        { rules: { exit: { swing: '9:9' } } },
        { rules: { exit: { swing: 'tight' } } },
        { rules: { exit: { daytrade: '0.5:2' } } },
        { rules: { max_wait_min: { swing: -1 } } },
        { rules: { max_wait_min: { swing: 50_000 } } },
        { rules: { swap_max_cost_r: 11 } },
        { rules: { scalp_flat_et: '25:00' } },
        { rules: { cancel_stale: 'swing' } },
        { rules: { cancel_stale: ['weekly'] } },
        { rules: { cancel_on_stop: 'yes' } },
        { rules: [] },
    ]) {
        assert.throws(() => parseProfileValues({ ...BASE, ...bad }), BadRequestException, JSON.stringify(bad));
    }
});

// ---- the settings a profile is applied through ----
function bot({ env = {}, geminiKey = 'key', file = null } = {}) {
    const o = Object.create(GoldAutomateService.prototype);
    o.logger = { log() {}, warn() {}, error() {}, debug() {} };
    o.overrides = new Map();
    o.configService = { get: (k, d) => (k === 'GOLD_SETTINGS_FILE' && file ? file : (env[k] ?? d)) };
    o.goldGeminiService = { apiKey: geminiKey, config: { has_key: !!geminiKey }, setRuntime() {} };
    o.goldAiService = { hasKey: false, setRuntime() {} };
    o.activity = { push() {} };
    o.instruments = { active: { key: 'XAUUSD' } };
    o.runtimeEnabled = null;
    o.runtimeModes = null;
    o.runtimeInstruments = null;
    o.settingsLoaded = true;
    o.persisted = 0;
    o.persistOverrides = () => o.persisted++;
    o.getSettings = () => ({ risk_profile: o.riskProfileState() });
    o.getStatus = () => ({ enabled: o.isEnabled() });
    return o;
}

test('with nothing set, the rules in force are the built-in ones', () => {
    assert.deepEqual(bot().rulesState(), {
        exit: { scalp: 'rule', intraday: 'rule', swing: 'rule', position: 'rule' },
        max_wait_min: { scalp: 0, intraday: 0, swing: 720, position: 0 },
        swap_max_cost_r: 0.1,
        scalp_flat_et: '16:50',
        cancel_stale: ['swing', 'position'],
        cancel_on_stop: true,
    });
});

test('applying a profile body sets every rule, over whatever the environment says', () => {
    // this machine's .env asks for the near swing target and a 6-hour wait
    const o = bot({ env: { GOLD_EXIT_SWING: '0.5:2', GOLD_MAX_WAIT_MIN_SWING: '360', GOLD_CANCEL_STALE: 'off' } });
    assert.equal(o.rulesState().exit.swing, '0.5:2');
    assert.deepEqual(o.rulesState().cancel_stale, []);
    const body = resolveProfile(byId('builtin:port100-high').values, null);
    o.setSettings(body, { riskProfile: { id: 'builtin:port100-high', name: 'Port $100 · high risk', applied: body } });
    const r = o.rulesState();
    assert.equal(r.exit.swing, 'rule', 'the profile puts the rule\'s own exit back');
    assert.equal(r.max_wait_min.swing, 720);
    assert.deepEqual(r.cancel_stale, ['swing', 'position']);
    assert.equal(o.overrides.get('GOLD_AI_MODE'), 'assist');
    assert.equal(o.persisted, 1, 'saved in one step');
    assert.deepEqual(o.riskProfileState(), { id: 'builtin:port100-high', name: 'Port $100 · high risk', modified: false, changed: [] });
});

test('a rule or the AI changed by hand afterwards marks the profile as modified, by name', () => {
    const o = bot();
    const body = resolveProfile(byId('builtin:balanced').values, 10_000);
    o.setSettings(body, { riskProfile: { id: 'builtin:balanced', name: 'Balanced', applied: body } });
    assert.equal(o.riskProfileState().modified, false);
    assert.equal(o.rulesState().exit.swing, '0.5:2');
    o.setSettings({ exit_swing: 'rule', max_wait_min_swing: 0 });
    assert.deepEqual(o.riskProfileState().changed, ['exit_swing', 'max_wait_min_swing']);
    o.setSettings({ exit_swing: '0.5:2', max_wait_min_swing: 720, ai_mode: 'off' });
    assert.deepEqual(o.riskProfileState().changed, ['ai_mode']);
});

test('each rule can be set alone; a value the bot cannot read is refused and nothing changes', () => {
    const o = bot();
    o.setSettings({ scalp_flat_et: 'off', cancel_stale: ['position'], cancel_on_stop: false, swap_max_cost_r: 0 });
    const r = o.rulesState();
    assert.equal(r.scalp_flat_et, 'off');
    assert.deepEqual(r.cancel_stale, ['position']);
    assert.equal(r.cancel_on_stop, false);
    assert.equal(r.swap_max_cost_r, 0);
    const before = JSON.stringify([...o.overrides]);
    for (const bad of [
        { exit_swing: '0.5' },
        { exit_swing: '6:1' },
        { scalp_flat_et: 'noon' },
        { cancel_stale: 'swing,weekly' },
        { cancel_on_stop: 'maybe' },
        { max_wait_min_swing: -5 },
        { swap_max_cost_r: 99 },
        // one bad field refuses the whole body: the good one beside it is not applied
        { exit_intraday: '0.75:1', scalp_flat_et: '99:99' },
    ]) {
        assert.throws(() => o.setSettings(bad), DomainError, JSON.stringify(bad));
    }
    assert.equal(JSON.stringify([...o.overrides]), before);
});

// ---- applying through the profile service ----
function service(automate) {
    const calls = [];
    const svc = new RiskProfilesService(
        {},
        {
            isEnabled: () => false,
            selectionIs: () => false,
            aiAssistBlocker: () => null,
            setSettings: (body, opts) => {
                calls.push(['setSettings', body, opts]);
                return {};
            },
            setSelection: (...a) => calls.push(['setSelection', ...a]),
            ...automate,
        },
        { summary: async () => ({ balance: 10_000 }) },
    );
    return { svc, calls };
}

test('a profile with the AI check applies with it when the key is there', async () => {
    const { svc, calls } = service({});
    const out = await svc.apply('builtin:conservative');
    assert.equal(calls[0][1].ai_mode, 'assist');
    assert.equal(calls[0][1].ai_strictness, 'strict');
    assert.deepEqual(out.notes, []);
});

test('without the key the profile still applies, with the AI off, and says so', async () => {
    const { svc, calls } = service({ aiAssistBlocker: () => 'GEMINI_API_KEY is not set' });
    const out = await svc.apply('builtin:conservative');
    assert.equal(calls[0][1].ai_mode, 'off');
    assert.equal(calls[0][1].ai_strictness, undefined);
    assert.equal(calls[0][1].risk_usd_per_trade, 50, 'the limits did not wait for an API key');
    assert.equal(calls[0][2].riskProfile.applied.ai_mode, 'off', 'the marker records what was really applied');
    assert.match(out.notes[0], /GEMINI_API_KEY is not set: applied with the AI off/);
    assert.deepEqual(calls.map((c) => c[0]), ['setSettings', 'setSelection']);
});

test('the AI check runs on Gemini: no key, or Claude as the provider, blocks it', () => {
    assert.equal(bot().aiAssistBlocker(), null);
    assert.match(bot({ geminiKey: '' }).aiAssistBlocker(), /GEMINI_API_KEY is not set/);
    assert.match(bot({ env: { GOLD_AI_PROVIDER: 'claude' } }).aiAssistBlocker(), /Claude/);
});

test('selectionIs compares what the loop trades, in any order and case', () => {
    const o = bot();
    o.runtimeModes = ['swing', 'intraday'];
    o.runtimeInstruments = 'EURUSD,USDJPY';
    assert.equal(o.selectionIs(['intraday', 'swing'], ['usdjpy', 'EURUSD']), true);
    assert.equal(o.selectionIs(['intraday'], ['EURUSD', 'USDJPY']), false);
    assert.equal(o.selectionIs(['intraday', 'swing'], ['EURUSD', 'USDJPY', 'XAUUSD']), false);
});

// ---- the intraday sessions travel with the selection ----
test('the loop trades London open unless sessions are picked; a start names them, an unknown name stops it', () => {
    const o = bot();
    assert.deepEqual(o.intradaySessions(), ['london']);
    o.runtimeEnabled = false;
    o.setAutomate(true, ['intraday'], ['EURUSD'], ['new-york-open', 'london']);
    assert.deepEqual(o.intradaySessions(), ['london', 'new-york-open'], 'kept in the order of the trading day');
    assert.equal(o.selectionIs(['intraday'], ['EURUSD']), false, 'a selection without sessions means London open alone');
    assert.equal(o.selectionIs(['intraday'], ['EURUSD'], ['new-york-open', 'london']), true);
    // a start that names no sessions leaves them as they are
    o.setAutomate(true, ['intraday'], ['EURUSD']);
    assert.deepEqual(o.intradaySessions(), ['london', 'new-york-open']);
    // an unknown name is refused before the loop is switched
    o.runtimeEnabled = false;
    assert.throws(() => o.setAutomate(true, ['intraday'], ['EURUSD'], ['london', 'tokyo']), DomainError);
    assert.equal(o.isEnabled(), false);
    assert.deepEqual(o.intradaySessions(), ['london', 'new-york-open']);
    // the setting is read when nothing was picked at runtime
    const env = bot({ env: { GOLD_INTRADAY_SESSIONS: 'asia-open,london' } });
    assert.deepEqual(env.intradaySessions(), ['asia-open', 'london']);
    assert.deepEqual(bot({ env: { GOLD_INTRADAY_SESSIONS: 'nonsense' } }).intradaySessions(), ['london'], 'an unreadable setting = the default');
});

test('the sessions offered: every one of them, with its hours and what it made alone', () => {
    const options = bot().intradaySessionOptions(INSTRUMENTS.EURUSD);
    assert.deepEqual(
        options.map((x) => x.key),
        ['asia-open', 'asia-midday', 'pre-london', 'london', 'london-midday', 'new-york-open', 'new-york-afternoon', 'new-york-close'],
        'in the order of a trading day',
    );
    const ny = options.find((x) => x.key === 'new-york-open');
    assert.deepEqual(ny, {
        key: 'new-york-open',
        name: 'New York open',
        range: '03:00–09:00 New York range',
        from: 550,
        to: 720,
        fills_per_week: 8.2,
        mean_r: -0.002,
    });
    const london = options.find((x) => x.key === 'london');
    assert.deepEqual([london.from, london.to, london.range], [150, 420, 'Asian range']);
});

test('a profile strategy may name sessions; without them it sets London open, so none stay behind', async () => {
    const values = {
        risk_per_trade: { unit: 'usd', value: 5 },
        daily_max_loss: { unit: 'usd', value: 15 },
        max_open_positions: 1,
        max_open_positions_total: 1,
        min_confidence: 6,
        loss_cooldown_bars: 1,
        scalp_max_per_day: 10,
    };
    const parsed = parseProfileValues({
        ...values,
        strategy: { modes: ['intraday'], instruments: ['EURUSD'], sessions: ['new-york-open', 'London'] },
    });
    assert.deepEqual(parsed.strategy.sessions, ['london', 'new-york-open']);
    assert.throws(
        () => parseProfileValues({ ...values, strategy: { modes: ['intraday'], instruments: ['EURUSD'], sessions: ['lunch'] } }),
        /strategy\.sessions must be a list of names from: asia-open, /,
    );
    assert.equal(parseProfileValues({ ...values, strategy: { modes: ['intraday'], instruments: ['EURUSD'] } }).strategy.sessions, undefined);
    // a built-in profile carries no sessions: applying it sets London open
    const { svc, calls } = service({});
    await svc.apply('builtin:port50');
    const sel = calls.find((c) => c[0] === 'setSelection');
    assert.deepEqual(sel[3], ['london']);
    // ... and is refused on a running loop that trades other sessions, although modes and instruments match
    const seen = [];
    const running = service({ isEnabled: () => true, selectionIs: (...a) => (seen.push(a), false) });
    await assert.rejects(() => running.svc.apply('builtin:port50'), /Stop the loop first: this profile also sets the modes, instruments and intraday sessions/);
    assert.deepEqual(seen[0][2], ['london']);
});

// ---- the loop across a restart ----
function tmpSettingsFile() {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'zt-loop-'));
    return { dir, file: path.join(dir, 'runtime-settings.json'), state: path.join(dir, 'loop-state.json') };
}

test('without GOLD_RESUME_LOOP a restart leaves the loop off, but every start and stop is written down', () => {
    const t = tmpSettingsFile();
    const o = bot({ file: t.file });
    o.setAutomate(true, ['intraday'], ['EURUSD']);
    // written, not read: the file is read only with the setting on
    assert.equal(JSON.parse(fs.readFileSync(t.state, 'utf8')).running, true);
    const next = bot({ file: t.file });
    assert.equal(next.restoreLoopState(), false);
    assert.equal(next.isEnabled(), false);
    assert.deepEqual(
        { on: next.resumeState().on, saved: next.resumeState().saved },
        { on: false, saved: 'running' },
    );
    assert.match(next.resumeLine(false), /^After this restart the loop is off: GOLD_RESUME_LOOP is not "true" in this service's environment \(it was running before the restart; press Start, or set GOLD_RESUME_LOOP=true and redeploy\)$/);
    fs.rmSync(t.dir, { recursive: true });
});

test('the setting added while the loop runs: the deploy that brings it resumes the loop (until 17 Dec it came back off)', () => {
    const t = tmpSettingsFile();
    // the loop is started while GOLD_RESUME_LOOP is not set
    bot({ file: t.file }).setAutomate(true, ['intraday'], ['EURUSD']);
    // the owner sets GOLD_RESUME_LOOP=true and redeploys, without pressing anything
    const deployed = bot({ env: { GOLD_RESUME_LOOP: 'true' }, file: t.file });
    assert.equal(deployed.restoreLoopState(), true);
    assert.equal(deployed.isEnabled(), true);
    assert.equal(deployed.resumeLine(true), 'GOLD_RESUME_LOOP is on: the loop was running before the restart and runs again');
    assert.equal(deployed.resumeState().on, true);
    assert.equal(deployed.resumeState().saved, 'running');
    assert.match(deployed.resumeState().saved_at, /^\d{4}-\d\d-\d\dT/);
    fs.rmSync(t.dir, { recursive: true });
});

test('GOLD_RESUME_LOOP is read as on with quotes, spaces or capitals around "true", and off for anything else', () => {
    for (const v of ['true', 'TRUE', ' True ', '"true"', "'true'", ' "true" ']) {
        assert.equal(bot({ env: { GOLD_RESUME_LOOP: v } }).resumeState().on, true, JSON.stringify(v));
    }
    for (const v of ['', 'false', '"false"', '1', 'yes', 'on', '"true', 'truee']) {
        assert.equal(bot({ env: { GOLD_RESUME_LOOP: v } }).resumeState().on, false, JSON.stringify(v));
    }
});

test('the start-up line says why the loop is off: nothing saved yet, stopped before, or a state that cannot be read', () => {
    const t = tmpSettingsFile();
    const env = { GOLD_RESUME_LOOP: 'true' };
    assert.equal(
        bot({ env, file: t.file }).resumeLine(false),
        'GOLD_RESUME_LOOP is on, but no start or stop has been saved on this server yet: the loop stays off. Press Start once; from then on a restart brings it back',
    );
    assert.deepEqual(bot({ env, file: t.file }).resumeState(), { on: true, saved: null, saved_at: null });
    bot({ file: t.file }).setAutomate(false);
    assert.equal(bot({ env, file: t.file }).resumeLine(false), 'GOLD_RESUME_LOOP is on: the loop was stopped before the restart, so it stays off');
    assert.equal(bot({ env, file: t.file }).resumeState().saved, 'stopped');
    assert.equal(bot({ file: t.file }).resumeLine(false), 'After this restart the loop is off: GOLD_RESUME_LOOP is not "true" in this service\'s environment');
    fs.writeFileSync(t.state, '{"running": "yes"');
    assert.equal(bot({ env, file: t.file }).resumeLine(false), 'GOLD_RESUME_LOOP is on, but the saved loop state cannot be read: the loop stays off');
    assert.deepEqual(bot({ env, file: t.file }).resumeState(), { on: true, saved: null, saved_at: null });
    fs.writeFileSync(t.state, 'not json');
    assert.equal(bot({ env, file: t.file }).resumeState().saved, null);
    fs.rmSync(t.dir, { recursive: true });
});

test('with GOLD_RESUME_LOOP a running loop comes back after a restart, and a stopped one stays stopped', () => {
    const t = tmpSettingsFile();
    const env = { GOLD_RESUME_LOOP: 'true' };
    const o = bot({ env, file: t.file });
    // before the first Start there is no state: the environment decides, as without the setting
    assert.equal(bot({ env, file: t.file }).restoreLoopState(), false);
    assert.equal(bot({ env: { ...env, GOLD_AUTOMATE_ENABLED: 'true' }, file: t.file }).isEnabled(), true);

    o.setAutomate(true, ['intraday'], ['EURUSD']);
    assert.equal(JSON.parse(fs.readFileSync(t.state, 'utf8')).running, true);
    const back = bot({ env, file: t.file });
    assert.equal(back.restoreLoopState(), true);
    assert.equal(back.isEnabled(), true);

    o.setAutomate(false);
    assert.equal(JSON.parse(fs.readFileSync(t.state, 'utf8')).running, false);
    // the owner pressed Stop: it stays stopped, even where the environment would start it
    const stopped = bot({ env: { ...env, GOLD_AUTOMATE_ENABLED: 'true' }, file: t.file });
    assert.equal(stopped.restoreLoopState(), false);
    assert.equal(stopped.isEnabled(), false);
    fs.rmSync(t.dir, { recursive: true });
});

test('a loop state that cannot be read leaves the loop off', () => {
    const t = tmpSettingsFile();
    fs.writeFileSync(t.state, '{"running": "yes"');
    const o = bot({ env: { GOLD_RESUME_LOOP: 'true', GOLD_AUTOMATE_ENABLED: 'true' }, file: t.file });
    assert.equal(o.restoreLoopState(), false);
    assert.equal(o.isEnabled(), false, 'what was running is not known: off, whatever the environment says');
    fs.rmSync(t.dir, { recursive: true });
});

test('the loop state is kept apart from the settings: the round records hash the settings', () => {
    const t = tmpSettingsFile();
    const o = bot({ env: { GOLD_RESUME_LOOP: 'true' }, file: t.file });
    o.setAutomate(true, ['intraday'], ['EURUSD']);
    assert.ok(![...o.overrides.keys()].some((k) => /LOOP|RUNNING|ENABLED/.test(k)));
    fs.rmSync(t.dir, { recursive: true });
});
