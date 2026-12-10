/**
 * Profiles for accounts of about $50 and $100, and what they need from the bot.
 *
 * At 0.01 lot the risk budget does not size a trade, it decides which trades are taken, so a
 * profile for a small account is a budget, a selection of modes and instruments (its strategy) and
 * a floor under the account. docs/strategy-research.md, addendum I, has the replay behind them.
 *
 *  - a profile may carry a strategy; applying it sets the loop's selection and never starts the loop
 *  - a profile may carry an account floor; below it the loop opens nothing new
 *  - the selection survives a restart; whether the loop runs never does
 *  - a lot that only rounding up puts over the budget steps down; the trade is not refused
 *
 * Uses dist/ (no broker, no network, no Mongo): npm run build:api && node --test test/small-accounts.test.js
 */
const { test } = require('node:test');
const assert = require('node:assert/strict');
const path = require('path');
const { BadRequestException, ConflictException } = require('@nestjs/common');

const DIST = path.join(__dirname, '..', 'dist');
const { BUILT_IN_PROFILES, parseProfileValues, resolveProfile } = require(path.join(DIST, 'risk-profiles/risk-profile-values'));
const { RiskProfilesService } = require(path.join(DIST, 'risk-profiles/risk-profiles.service'));
const { GoldAutomateService } = require(path.join(DIST, 'gold/gold-automate.service'));
const { DomainError } = require(path.join(DIST, 'gold/domain/domain-error'));
const { orderLots } = require(path.join(DIST, 'gold/domain/lot-size'));
const { INSTRUMENTS } = require(path.join(DIST, 'gold/domain/instruments'));

const byId = (id) => BUILT_IN_PROFILES.find((p) => p.id === id);
const BASE = {
    risk_per_trade: { unit: 'usd', value: 5 },
    daily_max_loss: { unit: 'usd', value: 15 },
    max_open_positions: 1,
    max_open_positions_total: 1,
    min_confidence: 6,
    loss_cooldown_bars: 1,
    scalp_max_per_day: 1,
};

// ---- the built-in profiles ----
test('four small-account profiles exist, each with a budget, a daily stop of three budgets, a floor and a strategy', () => {
    for (const [id, account] of [['builtin:port50', 50], ['builtin:port50-high', 50], ['builtin:port100', 100], ['builtin:port100-high', 100]]) {
        const p = byId(id);
        assert.ok(p, id);
        const body = resolveProfile(p.values, null); // dollar amounts: no balance needed
        assert.ok(body, `${id} applies without a balance`);
        assert.equal(body.daily_max_loss_usd, 3 * body.risk_usd_per_trade, id);
        assert.equal(body.min_balance_usd, 0.2 * account, `${id}: floor at 20% of the account`);
        assert.ok(p.values.strategy.modes.includes('intraday'));
        assert.ok(!p.values.strategy.modes.includes('scalp'), 'scalp is the one setup measured as losing');
        assert.match(p.description, /Replay 2018-2026/);
    }
    // "meant to last" risks 2-4% of the account a trade, "high risk" 10-12% (the $50 ones were raised by addendum O)
    assert.equal(resolveProfile(byId('builtin:port50').values, null).risk_usd_per_trade, 2);
    assert.equal(resolveProfile(byId('builtin:port100').values, null).risk_usd_per_trade, 2);
    assert.equal(resolveProfile(byId('builtin:port50-high').values, null).risk_usd_per_trade, 6);
    assert.equal(resolveProfile(byId('builtin:port100-high').values, null).risk_usd_per_trade, 10);
    // the high-risk descriptions say what the replay did, both ways (the account replay of addendum N)
    assert.match(byId('builtin:port50-high').description, /24% doubled, 43% fell below \$10/);
    assert.match(byId('builtin:port100-high').description, /22% doubled, 56% fell below \$20/);
    // ... and every one says how often it trades: a day without a trade is the usual day (addendum L)
    assert.match(byId('builtin:port50').description, /Two or three trades a week: every second weekday brings none.*5% doubled, 5% fell below \$10/);
    assert.match(byId('builtin:port50-high').description, /About three trades a week: every second weekday brings none/);
    assert.match(byId('builtin:port100').description, /About three trades a week: every second weekday brings none/);
    assert.match(byId('builtin:port100-high').description, /About four trades a week: one weekday in four brings none/);
});

test('the three-at-a-time profiles: twice the budget of the high-risk one, its floor, three slots, intraday only, and the nearest odds', () => {
    assert.equal(byId('builtin:port50-high2'), undefined, 'two at a time became three at a time on 8 Dec 2026');
    assert.equal(byId('builtin:port100-high2'), undefined);
    for (const [id, parent] of [['builtin:port50-high3', 'builtin:port50-high'], ['builtin:port100-high3', 'builtin:port100-high']]) {
        const p = byId(id);
        const a = resolveProfile(p.values, null);
        const b = resolveProfile(byId(parent).values, null);
        for (const k of ['min_balance_usd', 'max_open_positions']) assert.equal(a[k], b[k], `${id}: ${k}`);
        // twice the amount since 8 Dec 2026 (the owner's choice, no replay), and what goes with it:
        // the daily stop is still three trades, and no lot cap of the profile holds the lot back
        assert.equal(a.risk_usd_per_trade, 2 * b.risk_usd_per_trade, `${id}: twice the budget`);
        assert.equal(a.daily_max_loss_usd, 3 * a.risk_usd_per_trade, `${id}: a daily stop of three trades`);
        assert.equal(p.values.max_lot, undefined, `${id}: no lot cap`);
        assert.match(p.description, /has no replay of its own/, id);
        assert.equal(a.max_open_positions_total, 3, id);
        assert.equal(b.max_open_positions_total, 1, parent);
        // a waiting swing order would hold a slot: with swing the profile fills less often, not more
        assert.deepEqual(p.values.strategy.modes, ['intraday'], id);
        assert.match(p.description, /More trades, and the account falls below the floor (far )?more often than one at a time/);
    }
    assert.equal(resolveProfile(byId('builtin:port50-high3').values, null).risk_usd_per_trade, 12);
    assert.equal(resolveProfile(byId('builtin:port100-high3').values, null).risk_usd_per_trade, 20);
    assert.match(byId('builtin:port50-high3').description, /about \$12 \(24%\) a trade.*\$36, the daily stop.*\$6 a trade 23% doubled, 72% fell below \$10; \$10 a trade 16% doubled, 81%/);
    assert.match(byId('builtin:port100-high3').description, /about \$20 \(20%\) a trade.*\$60, the daily stop.*\$10 a trade 21% doubled, 71% fell below \$20/);
    // the doubled lot keeps the rule's stop and target: twice the lot on the same distance
    const stop = 0.00171 * INSTRUMENTS.EURUSD.unitsPerLot; // 17.1 pips of EURUSD: $171 a lot
    assert.equal(orderLots(6 / stop, stop, 6 * 1.2), 0.04);
    assert.equal(orderLots(12 / stop, stop, 12 * 1.2), 0.07);
    assert.equal(orderLots(20 / stop, stop, 20 * 1.2), 0.12);
});

test('the fourth step: three at a time with two and a half times its amount, everything else the same, and no figure it has not earned', () => {
    for (const [id, parent, usd] of [['builtin:port50-high3-30', 'builtin:port50-high3', 30], ['builtin:port100-high3-50', 'builtin:port100-high3', 50]]) {
        const p = byId(id);
        assert.ok(p, id);
        const a = resolveProfile(p.values, null);
        const b = resolveProfile(byId(parent).values, null);
        assert.equal(a.risk_usd_per_trade, usd, id);
        assert.equal(a.risk_usd_per_trade, 2.5 * b.risk_usd_per_trade, `${id}: 2.5 x the amount of three at a time`);
        assert.equal(a.daily_max_loss_usd, 3 * a.risk_usd_per_trade, `${id}: a daily stop of three trades`);
        for (const k of ['min_balance_usd', 'max_open_positions', 'max_open_positions_total', 'min_confidence']) assert.equal(a[k], b[k], `${id}: ${k}`);
        assert.deepEqual(p.values.strategy, byId(parent).values.strategy, id);
        assert.deepEqual(p.values.ai, byId(parent).values.ai, `${id}: the AI check stays on`);
        assert.deepEqual(p.values.rules, byId(parent).values.rules, `${id}: the rule's own stop and target`);
        assert.equal(p.values.max_lot, undefined, `${id}: no lot cap`);
        // it says what it is: no replay behind it, and more at stake at once than the account holds
        assert.match(p.description, /no replay of its own/, id);
        assert.match(p.description, /more than the account holds/, id);
        assert.match(p.name, new RegExp(`3 at a time · \\$${usd} a trade$`), id);
    }
    // the same stop, the same target, a larger lot: 17.1 pips of EURUSD at $30 and at $50
    const stop = 0.00171 * INSTRUMENTS.EURUSD.unitsPerLot;
    assert.equal(orderLots(30 / stop, stop, 30 * 1.2), 0.18);
    assert.equal(orderLots(50 / stop, stop, 50 * 1.2), 0.29);
});

test('the strategy tests: three at a time of each account with every account limit off, and nothing else changed', () => {
    for (const [id, parent, usd] of [['builtin:test50', 'builtin:port50-high3', 12], ['builtin:test100', 'builtin:port100-high3', 20], ['builtin:test150', 'builtin:port100-high3', 30]]) {
        const p = byId(id);
        assert.ok(p, id);
        const a = resolveProfile(p.values, null);
        assert.equal(a.risk_usd_per_trade, usd, id);
        // the limits that are off
        assert.equal(a.max_open_positions, 0, `${id}: no cap per instrument`);
        assert.equal(a.max_open_positions_total, 0, `${id}: no cap in total`);
        assert.equal(a.daily_max_loss_usd, 0, `${id}: no daily stop`);
        assert.equal(a.min_balance_usd, 0, `${id}: no floor, and the floor of the profile before it is cleared`);
        assert.equal(a.loss_cooldown_bars, 0, `${id}: no pause after a loss`);
        // what is copied: what it trades, the AI check, the order rules, the confidence bar
        const b = byId(parent).values;
        assert.deepEqual(p.values.strategy, b.strategy, id);
        assert.deepEqual(p.values.ai, b.ai, `${id}: the AI check stays on`);
        assert.deepEqual(p.values.rules, b.rules, id);
        assert.equal(p.values.min_confidence, b.min_confidence, id);
        assert.match(p.description, /A test of the rules, not an account to keep/, id);
        assert.match(p.description, /Nothing stops a run of losses here/, id);
    }
    assert.equal(resolveProfile(byId('builtin:test50').values, null).risk_usd_per_trade, resolveProfile(byId('builtin:port50-high3').values, null).risk_usd_per_trade);
    assert.equal(resolveProfile(byId('builtin:test100').values, null).risk_usd_per_trade, resolveProfile(byId('builtin:port100-high3').values, null).risk_usd_per_trade);
    // a saved profile may carry 0 = no cap per instrument too, and nothing below it
    assert.equal(parseProfileValues({ ...BASE, max_open_positions: 0 }).max_open_positions, 0);
    assert.throws(() => parseProfileValues({ ...BASE, max_open_positions: -1 }), BadRequestException);
});

test('a profile without a floor clears the floor of the one applied before it', () => {
    const balanced = resolveProfile(byId('builtin:balanced').values, 10_000);
    assert.equal(balanced.min_balance_usd, 0);
    assert.equal(balanced.risk_usd_per_trade, 100);
});

// ---- parsing ----
test('a strategy is read case-insensitively, in a fixed order, and rejects what the bot does not know', () => {
    const v = parseProfileValues({ ...BASE, strategy: { modes: ['Swing', 'intraday'], instruments: ['usdjpy', 'EURUSD'] } });
    assert.deepEqual(v.strategy, { modes: ['intraday', 'swing'], instruments: ['EURUSD', 'USDJPY'] });
    assert.equal(parseProfileValues(BASE).strategy, undefined);
    for (const bad of [
        { modes: [], instruments: ['EURUSD'] },
        { modes: ['intraday'], instruments: [] },
        { modes: ['daytrade'], instruments: ['EURUSD'] },
        { modes: ['intraday'], instruments: ['BTCUSD'] },
        { modes: 'intraday', instruments: ['EURUSD'] },
        'intraday',
    ]) {
        assert.throws(() => parseProfileValues({ ...BASE, strategy: bad }), BadRequestException, JSON.stringify(bad));
    }
});

test('an account floor is an amount in dollars or in % of the balance', () => {
    assert.deepEqual(parseProfileValues({ ...BASE, min_balance: { unit: 'usd', value: 10 } }).min_balance, { unit: 'usd', value: 10 });
    assert.equal(resolveProfile(parseProfileValues({ ...BASE, min_balance: { unit: 'pct', value: 20 } }), 50).min_balance_usd, 10);
    assert.equal(resolveProfile(parseProfileValues({ ...BASE, min_balance: { unit: 'pct', value: 20 } }), null), null, 'a % needs the balance');
    assert.throws(() => parseProfileValues({ ...BASE, min_balance: { unit: 'usd', value: -1 } }), BadRequestException);
    assert.throws(() => parseProfileValues({ ...BASE, min_balance: { unit: 'pct', value: 101 } }), BadRequestException);
});

// ---- applying ----
const SAVED_ID = '507f1f77bcf86cd799439011';
function service({ running = false, balance = 50, selection = null } = {}) {
    const calls = [];
    const same = (a, b) => [...a].sort().join() === [...b].sort().join();
    const automate = {
        isEnabled: () => running,
        // the selection the loop has now: null = something no profile asks for
        selectionIs: (modes, instruments) => !!selection && same(selection.modes, modes) && same(selection.instruments, instruments),
        aiAssistBlocker: () => null,
        setSettings: (body, opts) => {
            calls.push(['setSettings', body, opts]);
            return { ok: true };
        },
        setSelection: (modes, instruments) => calls.push(['setSelection', modes, instruments]),
        riskProfileState: () => null,
    };
    // one saved profile, as the dashboard stores it: limits only, no strategy
    const model = { findById: async (id) => (id === SAVED_ID ? { _id: id, name: 'Saved limits', values: { ...BASE } } : null) };
    const svc = new RiskProfilesService(model, automate, { summary: async () => ({ balance }) });
    return { svc, calls };
}

test('applying a small-account profile sets the limits, then the selection — and never starts the loop', async () => {
    const { svc, calls } = service();
    const out = await svc.apply('builtin:port50');
    assert.deepEqual(calls.map((c) => c[0]), ['setSettings', 'setSelection']);
    // the limits; the AI and the order rules that come with the profile are in test/profile-bundles.test.js
    const limits = Object.fromEntries(Object.entries(calls[0][1]).filter(([k]) => !/^(ai_|exit_|max_wait_|swap_|scalp_flat|cancel_)/.test(k)));
    assert.deepEqual(limits, {
        risk_usd_per_trade: 2,
        daily_max_loss_usd: 6,
        max_open_positions: 1,
        max_open_positions_total: 1,
        min_confidence: 6,
        loss_cooldown_bars: 1,
        scalp_max_per_day: 1,
        min_balance_usd: 10,
    });
    assert.deepEqual(calls[1].slice(1), [['intraday'], ['EURUSD', 'GBPUSD', 'USDJPY']]);
    assert.deepEqual(out.strategy, { modes: ['intraday'], instruments: ['EURUSD', 'GBPUSD', 'USDJPY'] });
    assert.equal(out.profile.name, 'Port $50');
});

test('a profile with a strategy is refused whole while the loop runs', async () => {
    const { svc, calls } = service({ running: true });
    await assert.rejects(svc.apply('builtin:port100-high'), (e) => e instanceof ConflictException && /Stop the loop first/.test(e.message));
    assert.equal(calls.length, 0, 'not even the limits were changed');
});

test('a profile without a strategy applies under a running loop and leaves the selection alone', async () => {
    const { svc, calls } = service({ running: true, balance: 10_000 });
    const out = await svc.apply(SAVED_ID);
    assert.deepEqual(calls.map((c) => c[0]), ['setSettings']);
    assert.equal(out.strategy, null);
    assert.equal(out.profile.name, 'Saved limits');
});

test('a profile whose selection is the one already running applies under the loop: its limits change, the selection is not touched', async () => {
    const port100 = byId('builtin:port100').values.strategy;
    const { svc, calls } = service({ running: true, selection: port100 });
    const out = await svc.apply('builtin:port100');
    assert.deepEqual(calls.map((c) => c[0]), ['setSettings'], 'setSelection is refused under a running loop, and is not needed');
    assert.equal(calls[0][1].risk_usd_per_trade, 2);
    assert.deepEqual(out.strategy, port100);
    // one instrument more than the loop trades: refused whole
    await assert.rejects(svc.apply('builtin:port100-high'), ConflictException);
    assert.equal(calls.length, 1);
});

// ---- the loop's selection ----
function loop({ enabled = false, loaded = true } = {}) {
    const o = Object.create(GoldAutomateService.prototype);
    o.logger = { log() {}, warn() {}, error() {}, debug() {} };
    o.overrides = new Map();
    o.configService = { get: (k, d) => d };
    o.instruments = { active: { key: 'XAUUSD' } };
    o.runtimeEnabled = enabled;
    o.runtimeModes = null;
    o.runtimeInstruments = null;
    o.settingsLoaded = loaded;
    o.persisted = 0;
    o.persistOverrides = () => o.persisted++;
    o.getStatus = () => ({ enabled: o.isEnabled(), modes: o.enabledModes() });
    return o;
}

test('setSelection changes what the loop trades and leaves it off', () => {
    const o = loop();
    const st = o.setSelection(['intraday'], ['EURUSD', 'GBPUSD', 'USDJPY']);
    assert.equal(st.enabled, false);
    assert.equal(o.isEnabled(), false);
    assert.deepEqual(o.enabledModes(), ['intraday']);
    assert.deepEqual(o.enabledInstruments().map((p) => p.key), ['EURUSD', 'GBPUSD', 'USDJPY']);
});

test('setSelection is refused while the loop runs', () => {
    const o = loop({ enabled: true });
    assert.throws(() => o.setSelection(['intraday'], ['EURUSD']), (e) => e instanceof DomainError && /Stop the loop/.test(e.message));
    assert.equal(o.runtimeModes, null);
});

test('the selection is saved and read back after a restart; whether the loop runs is not', () => {
    const o = loop();
    o.setSelection(['intraday', 'swing'], ['EURUSD']);
    assert.equal(o.overrides.get('GOLD_MODES'), 'intraday,swing');
    assert.equal(o.overrides.get('GOLD_INSTRUMENTS'), 'EURUSD');
    assert.equal(o.persisted, 1);
    assert.ok(![...o.overrides.keys()].some((k) => /ENABLED/.test(k)), 'nothing about the loop being on');
    // "after the restart": no runtime selection, only what the settings file gave back
    const next = loop();
    next.overrides = new Map(o.overrides);
    assert.deepEqual(next.enabledModes(), ['intraday', 'swing']);
    assert.deepEqual(next.enabledInstruments().map((p) => p.key), ['EURUSD']);
    assert.equal(next.isEnabled(), false);
    // Start and Stop keep the selection too
    const started = loop();
    started.setAutomate(true, ['swing'], ['GBPUSD']);
    assert.equal(started.overrides.get('GOLD_MODES'), 'swing');
    started.setAutomate(false);
    assert.equal(started.overrides.get('GOLD_MODES'), 'swing', 'stopping gives no selection and changes none');
});

test('a service built outside the app never writes the settings file', () => {
    const o = loop({ loaded: false });
    o.setSelection(['intraday'], ['EURUSD']);
    assert.equal(o.persisted, 0);
    assert.equal(o.overrides.size, 0);
    assert.deepEqual(o.enabledModes(), ['intraday'], 'the selection still holds for this run');
});

// ---- the account floor ----
function floorBot(floor, balance) {
    const o = Object.create(GoldAutomateService.prototype);
    o.overrides = new Map(floor == null ? [] : [['GOLD_MIN_BALANCE_USD', String(floor)]]);
    o.configService = { get: (k, d) => d };
    o.asked = 0;
    o.account = {
        summary: async () => {
            o.asked++;
            return { balance };
        },
    };
    return o;
}

test('below the floor nothing new is opened, and the reason says so', async () => {
    const trace = { guards: {} };
    assert.match(await floorBot(10, 9.4).accountFloorBlock(trace), /balance 9\.40 USD is below the account floor of 10 USD/);
    const ok = floorBot(10, 31.2);
    assert.equal(await ok.accountFloorBlock(trace), null);
    assert.equal(trace.guards.balance_usd, 31.2, 'the balance that was read goes into the round record');
});

test('a balance that cannot be read counts as below the floor', async () => {
    assert.match(await floorBot(10, null).accountFloorBlock(), /cannot be read/);
});

test('no floor set: the balance is not even asked for', async () => {
    for (const floor of [null, 0, '']) {
        const o = floorBot(floor, 1);
        assert.equal(await o.accountFloorBlock(), null);
        assert.equal(o.asked, 0);
    }
});

// ---- the lot on a small budget (addendum N, 8 Dec 2026) ----
function sized(budget) {
    const o = Object.create(GoldAutomateService.prototype);
    o.overrides = new Map([['GOLD_RISK_USD_PER_TRADE', String(budget)]]);
    o.configService = { get: (k, d) => d };
    o.logger = { log() {}, warn() {}, error() {}, debug() {} };
    return o;
}
const EUR = INSTRUMENTS.EURUSD;
// $5 on a 31-pip stop is 0.016 lot. Rounded to the nearest step it is 0.02 lot and $6.20 at risk,
// more than the $6 the budget allows; 0.01 lot risks $3.10.
const BREAK_31 = { order_type: 'BUY_STOP', entry: 1.085, sl: 1.0819, tp1: 1.091, size: 'full', confidence: 7 };

test('a lot that only rounding up puts over the budget steps down, and the trade is taken', () => {
    const bot = sized(5);
    assert.equal(bot.resolveVolume('full', null, BREAK_31.entry, BREAK_31.sl, EUR), 0.01);
    assert.equal(bot.checkRiskBudget(BREAK_31, null, EUR), null, 'until 8 Dec 2026: "actual risk $6 at 0.02 lot exceeds the budget $5"');
    assert.equal(bot.skipBeforeAi(BREAK_31, null, EUR), null, 'and it goes on to the AI check');
});

test('a lot rounded up inside the tolerance is kept, a stop that does not fit at 0.01 lot is still refused, a larger budget sizes as before', () => {
    const bot = sized(5);
    // 29.4 pips: 0.017 lot -> 0.02 lot = $5.88, inside 1.2 x $5
    assert.equal(bot.resolveVolume('full', null, 1.085, 1.08206, EUR), 0.02);
    // 70 pips: $7 at 0.01 lot
    assert.match(bot.checkRiskBudget({ ...BREAK_31, sl: 1.078 }, null, EUR), /actual risk \$7 at 0\.01 lot exceeds the budget \$5/);
    assert.equal(sized(150).resolveVolume('full', null, BREAK_31.entry, BREAK_31.sl, EUR), 0.48);
    assert.equal(sized(1500).resolveVolume('full', null, 1.08, 1.077, EUR), 2, 'the lot cap of the instrument still applies');
});

test('orderLots: the nearest step, never below one step, one step down only when rounding up breaks the limit', () => {
    assert.equal(orderLots(0.0161, 310, 6), 0.01);
    assert.equal(orderLots(0.017, 294, 6), 0.02);
    assert.equal(orderLots(0.004, 1250, 6), 0.01, 'never below 0.01: the budget check then refuses it');
    assert.equal(orderLots(0.484, 310, 180), 0.48);
    assert.equal(orderLots(0.0161, null, null), 0.02, 'not sized by risk: the nearest step');
});

