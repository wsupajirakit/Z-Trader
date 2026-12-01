/**
 * Trade windows for the header badge and dialog (domain/trade-schedule.ts). They must say exactly
 * what the loop does: market open → session gate → mode.
 *
 * Uses dist/ (no broker, no network). Run: npm run build:api && node --test test/trade-schedule.test.js
 * Dates are December 2026: New York on EST (UTC−5), Bangkok UTC+7.
 * Rules (instruments.ts): scalp 02:00–05:00 ET, intraday 02:30–07:00 ET, news blackout 08:00–09:00 ET
 * (GBPUSD also 02:00–02:30 ET), no new trades after 12:00 ET Friday. Metals break 17:00–18:00 ET;
 * FX Sun 17:05 → Fri 16:55 ET.
 */
const { test } = require('node:test');
const assert = require('node:assert/strict');
const path = require('path');

const DIST = path.join(__dirname, '..', 'dist');
const ts = require(path.join(DIST, 'gold/domain/trade-schedule'));
const gate = require(path.join(DIST, 'gold/domain/session-gate'));
const { INSTRUMENTS } = require(path.join(DIST, 'gold/domain/instruments'));

const { XAUUSD: XAU, EURUSD: EUR, GBPUSD: GBP } = INSTRUMENTS;
const at = (iso) => new Date(iso);
const now = (mode, p, iso, runHours = [22]) => ts.modeNow(mode, p, at(iso), 15, runHours);

test('sessionBlock keeps its answers; sessionBlockInfo adds the kind', () => {
    const s = EUR.session;
    assert.equal(gate.sessionBlock('intraday', s, 3 * 60, 2), null);
    assert.deepEqual(gate.sessionBlockInfo('intraday', s, 8 * 60 + 30, 2), {
        kind: 'news',
        reason: 'news blackout 08:00-09:00 ET (US data 08:30 / ECB 08:15)',
    });
    assert.equal(gate.sessionBlockInfo('intraday', s, 12 * 60 + 30, 5).kind, 'friday');
    assert.equal(gate.sessionBlockInfo('intraday', s, 10 * 60, 2).kind, 'outside');
    assert.equal(gate.sessionBlockInfo('swing', s, 8 * 60 + 30, 2), null);
});

test('inside the intraday window: open until 07:00 ET', () => {
    const r = now('intraday', EUR, '2026-12-01T08:00:00Z'); // Tue 03:00 ET
    assert.equal(r.open, true);
    assert.equal(r.kind, 'window');
    assert.equal(r.reason, null);
    assert.equal(r.until, '2026-12-01T12:00:00.000Z'); // 07:00 ET
    assert.equal(r.next, null);
});

test('news blackout: closed, next window is tomorrow 02:30 ET', () => {
    const r = now('intraday', EUR, '2026-12-01T13:30:00Z'); // Tue 08:30 ET
    assert.equal(r.open, false);
    assert.match(r.reason, /news blackout/);
    assert.equal(r.next, '2026-12-02T07:30:00.000Z'); // Wed 02:30 ET
});

test('swing trades any time the market is open, until the Friday close', () => {
    const r = now('swing', EUR, '2026-12-04T17:30:00Z'); // Fri 12:30 ET, after the Friday cutoff
    assert.equal(r.open, true);
    assert.equal(r.kind, 'any');
    assert.equal(r.until, '2026-12-04T21:55:00.000Z'); // Fri 16:55 ET FX close
    const i = now('intraday', EUR, '2026-12-04T17:30:00Z');
    assert.equal(i.open, false);
    assert.match(i.reason, /Friday afternoon/);
});

test('weekend: FX closed, swing resumes at the Sunday open, intraday at Monday 02:30 ET', () => {
    const sw = now('swing', EUR, '2026-12-05T12:00:00Z'); // Sat
    assert.equal(sw.open, false);
    assert.match(sw.reason, /weekend/);
    assert.equal(sw.next, '2026-12-06T22:05:00.000Z'); // Sun 17:05 ET
    const id = now('intraday', EUR, '2026-12-05T12:00:00Z');
    assert.equal(id.next, '2026-12-07T07:30:00.000Z'); // Mon 02:30 ET
});

test('metals daily break: closed 17:00–18:00 ET, swing resumes at 18:00 ET', () => {
    const r = now('swing', XAU, '2026-12-01T22:30:00Z'); // Tue 17:30 ET
    assert.equal(r.open, false);
    assert.match(r.reason, /daily break/);
    assert.equal(r.next, '2026-12-01T23:00:00.000Z');
    const o = now('swing', XAU, '2026-12-01T20:00:00Z'); // Tue 15:00 ET
    assert.equal(o.until, '2026-12-01T22:00:00.000Z'); // break starts 17:00 ET
});

test('position: next daily run skips hours while the FX market is shut', () => {
    // Fri 22:10 UTC = 17:10 ET (closed), Sat closed, Sun 22:10 UTC = 17:10 ET (open since 17:05)
    const r = now('position', EUR, '2026-12-04T20:00:00Z');
    assert.equal(r.kind, 'daily');
    assert.deepEqual(r.run_utc_hours, [22]);
    assert.equal(r.next_run, '2026-12-06T22:10:00.000Z');
    // Tuesday: the run at 22:10 UTC falls while FX is open
    assert.equal(now('position', EUR, '2026-12-01T10:00:00Z').next_run, '2026-12-01T22:10:00.000Z');
});

test('strips: one char per 5-minute slot, window edges exact', () => {
    const from = at('2026-12-01T07:00:00Z'); // Tue 02:00 ET
    const s = ts.strips(EUR, ['intraday', 'swing'], from, 288, 5);
    assert.equal(s.market.length, 288);
    assert.equal(s.modes.intraday.length, 288);
    assert.equal(s.modes.intraday.slice(0, 6), 'XXXXXX'); // 02:00–02:25 ET
    assert.equal(s.modes.intraday[6], 'T'); // 02:30
    assert.equal(s.modes.intraday[59], 'T'); // 06:55
    assert.equal(s.modes.intraday[60], 'X'); // 07:00
    assert.equal(s.modes.intraday[72], 'N'); // 08:00 blackout
    assert.equal(s.modes.intraday[84], 'X'); // 09:00
    assert.equal(s.modes.swing[72], 'T'); // swing ignores the blackout
    assert.ok(/^O+$/.test(s.market)); // FX open all of Tuesday
    const g = ts.strips(GBP, ['scalp'], from, 12, 5);
    assert.equal(g.modes.scalp, 'NNNNNNTTTTTT'); // GBP UK-data blackout 02:00–02:30, then the scalp window
    const x = ts.strips(XAU, ['intraday'], at('2026-12-01T21:00:00Z'), 30, 5); // Tue 16:00 ET
    assert.equal(x.market[11], 'O'); // 16:55
    assert.equal(x.market[12], 'B'); // 17:00 break
    assert.equal(x.market[24], 'O'); // 18:00
    assert.equal(x.modes.intraday[12], 'C');
});

// ---- GoldAutomateService.tradeWindows(): every mode on every instrument, flagged selected/allowed ----
const { GoldAutomateService } = require(path.join(DIST, 'gold/gold-automate.service'));

function service({ modes = ['swing'], instruments = ['EURUSD'], enabled = false } = {}) {
    const o = Object.create(GoldAutomateService.prototype);
    o.overrides = new Map();
    o.configService = { get: (_k, d) => d };
    o.isEnabled = () => enabled;
    o.enabledModes = () => modes;
    o.enabledInstruments = () => instruments.map((k) => INSTRUMENTS[k]);
    return o;
}

test('tradeWindows: all four modes per instrument; gold allows intraday only', () => {
    // the state after a restart: active EURUSD only, GOLD_MODES default swing
    const tw = service().tradeWindows(at('2026-12-01T02:16:00Z')); // 09:16 BKK
    assert.deepEqual(
        tw.instruments.map((i) => i.key),
        ['XAUUSD', 'EURUSD', 'GBPUSD', 'USDJPY'],
    );
    assert.deepEqual(
        tw.instruments.map((i) => i.in_loop),
        [false, true, false, false],
    );
    const gold = tw.instruments[0];
    assert.deepEqual(
        gold.modes.map((m) => `${m.mode}:${m.allowed ? 'allowed' : 'no'}:${m.selected ? 'sel' : '-'}`),
        ['scalp:no:-', 'intraday:allowed:-', 'swing:no:sel', 'position:no:-'],
    );
    assert.deepEqual(gold.blocked_modes, ['swing']);
    const eur = tw.instruments[1];
    // 09:16 BKK: scalp/intraday shut (next 14:00 / 14:30 BKK), swing open (no window)
    assert.deepEqual(
        eur.modes.map((m) => [m.mode, m.open, m.next]),
        [
            ['scalp', false, '2026-12-01T07:00:00.000Z'],
            ['intraday', false, '2026-12-01T07:30:00.000Z'],
            ['swing', true, null],
            ['position', true, null],
        ],
    );
    assert.equal(eur.strip.modes.scalp.length, 288);
    assert.equal(eur.strip.modes.position.length, 288);
});

test('tradableModesFor is unchanged by allowedModesFor: selected ∩ allowed, in selection order', () => {
    const o = service({ modes: ['swing', 'intraday', 'scalp'] });
    assert.deepEqual(o.tradableModesFor(INSTRUMENTS.XAUUSD), ['intraday']);
    assert.deepEqual(o.tradableModesFor(INSTRUMENTS.EURUSD), ['swing', 'intraday', 'scalp']);
    o.overrides.set('GOLD_MODES_EURUSD', 'scalp');
    assert.deepEqual(o.tradableModesFor(INSTRUMENTS.EURUSD), ['scalp']);
    assert.deepEqual(o.allowedModesFor(INSTRUMENTS.EURUSD), ['scalp']);
});

test('status prices: all four instruments, not only the loop ones (quote strip went n/a, 1 Dec 2026)', () => {
    const o = service();
    o.ticks = new Map([
        ['XAUUSD', { bid: 4200.1, ask: 4200.4, at: Date.now() }],
        ['GBPUSD', { bid: 1.27, ask: 1.2701, at: Date.now() }],
    ]);
    o.getLastTick = GoldAutomateService.prototype.getLastTick;
    const prices = Object.fromEntries(
        ['XAUUSD', 'EURUSD', 'GBPUSD', 'USDJPY'].map((k) => {
            const t = o.getLastTick(INSTRUMENTS[k]);
            return [k, t ? t.bid : null];
        }),
    );
    assert.deepEqual(prices, { XAUUSD: 4200.1, EURUSD: null, GBPUSD: 1.27, USDJPY: null });
    // getStatus() builds prices from INSTRUMENT_KEYS, not enabledInstruments()
    const src = require('fs').readFileSync(path.join(DIST, 'gold/gold-automate.service.js'), 'utf8');
    assert.match(src, /prices: Object\.fromEntries\(instruments_1\.INSTRUMENT_KEYS\.map/);
});
