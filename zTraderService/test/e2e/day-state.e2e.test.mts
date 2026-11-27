/**
 * Today's trade memory (first range-break signals, breakouts placed, scalps counted) survives a
 * restart: it is read from day-state.json next to the settings file at start-up and written back on
 * every change. Without it a restart during the London session re-entered a break already traded.
 */
import { after, before, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { startApp, type TestApp } from './helpers/app.mts';

const dir = mkdtempSync(join(tmpdir(), 'zt-day-'));
const file = join(dir, 'day-state.json');
const today = new Date().toISOString().slice(0, 10);
const yesterday = new Date(Date.now() - 86_400_000).toISOString().slice(0, 10);

writeFileSync(
    file,
    JSON.stringify({
        breakout_signalled: {
            'USDJPY:intraday:BUY': { day: today, at: '08:30' },
            'EURUSD:scalp:SELL': { day: yesterday, at: '09:20' },
            'GBPUSD:scalp:BUY': { day: today, at: 'soon' },
            'GBPUSD:scalp:SELL': 'nonsense',
        },
        breakout_done: { 'XAUUSD:intraday:BUY': today, 'EURUSD:intraday:BUY': yesterday },
        scalp_count: {
            USDJPY: { day: today, count: 1 },
            EURUSD: { day: yesterday, count: 3 },
            GBPUSD: { day: today, count: -2 },
        },
    }),
);

let t: TestApp;
before(async () => {
    t = await startApp({ GOLD_SETTINGS_FILE: join(dir, 'runtime-settings.json') });
});
after(async () => {
    await t.close();
    rmSync(dir, { recursive: true, force: true });
});

const automate = () => t.get<any>('gold/gold-automate.service.js#GoldAutomateService');
const breakDecision = (order_type: string) => ({
    order_type,
    playbook_ref: 'intraday #2',
    entry: 159.4,
    sl: 159.2,
    tp1: 159.8,
    tp2: null,
    rr_tp1: 2,
    confidence: 7,
    reason: 'break',
});

describe("today's trade memory across a restart", () => {
    it("restores today's entries and drops stale or malformed ones", () => {
        const a = automate();
        assert.deepEqual(Object.fromEntries(a.breakoutSignalled), {
            'USDJPY:intraday:BUY': { day: today, at: '08:30' },
        });
        assert.deepEqual(Object.fromEntries(a.breakoutDone), { 'XAUUSD:intraday:BUY': today });
        assert.deepEqual(Object.fromEntries(a.scalpCount), { USDJPY: { day: today, count: 1 } });
    });

    it('a break signalled before the restart is not traded again after it', () => {
        const d = automate().firstBreakOnly(breakDecision('BUY_STOP'), 'intraday', { key: 'USDJPY' }, true);
        assert.equal(d.order_type, 'NO_TRADE');
        assert.match(d.reason, /BUY break was already signalled today at 08:30 UTC/);
    });

    it('a breakout placed before the restart blocks the same side, signal time unknown', () => {
        const d = automate().firstBreakOnly(breakDecision('BUY_STOP'), 'intraday', { key: 'XAUUSD' }, true);
        assert.equal(d.order_type, 'NO_TRADE');
        assert.match(d.reason, /BUY break was already signalled today — only the first break/);
    });

    it('a new first signal is written to the file at once; a read-only round writes nothing', () => {
        const a = automate();
        const dry = a.firstBreakOnly(breakDecision('SELL_STOP'), 'intraday', { key: 'GBPUSD' }, false);
        assert.equal(dry.order_type, 'SELL_STOP');
        assert.ok(!('GBPUSD:intraday:SELL' in JSON.parse(readFileSync(file, 'utf8')).breakout_signalled));

        const live = a.firstBreakOnly(breakDecision('SELL_STOP'), 'intraday', { key: 'GBPUSD' }, true);
        assert.equal(live.order_type, 'SELL_STOP');
        const saved = JSON.parse(readFileSync(file, 'utf8'));
        assert.equal(saved.breakout_signalled['GBPUSD:intraday:SELL'].day, today);
        assert.match(saved.breakout_signalled['GBPUSD:intraday:SELL'].at, /^\d{2}:\d{2}$/);
        // what was restored is still there, and yesterday's entries are gone for good
        assert.deepEqual(saved.breakout_signalled['USDJPY:intraday:BUY'], { day: today, at: '08:30' });
        assert.ok(!('EURUSD:scalp:SELL' in saved.breakout_signalled));
        assert.deepEqual(saved.breakout_done, { 'XAUUSD:intraday:BUY': today });
        assert.deepEqual(saved.scalp_count, { USDJPY: { day: today, count: 1 } });
    });
});
