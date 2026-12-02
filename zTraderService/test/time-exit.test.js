/**
 * Scalp time exit: a scalp position is closed at 16:50 New York on the day it was opened.
 *
 * Without it a scalp stayed open until its stop or target, overnight and over the weekend
 * (27 Nov 2026: a USDJPY scalp ran to the Sunday reopen). On 2018-2024 bars the exit changed the
 * result by +0.003 to +0.012R per trade (docs/strategy-research.md, addendum E).
 *
 * Uses dist/ (no broker, no network): npm run build:api && node --test test/time-exit.test.js
 */
const { test } = require('node:test');
const assert = require('node:assert/strict');
const path = require('path');

const DIST = path.join(__dirname, '..', 'dist');
const { parseFlatTime, scalpFlatAt } = require(path.join(DIST, 'gold/domain/time-exit'));
const { GoldAutomateService } = require(path.join(DIST, 'gold/gold-automate.service'));
const { INSTRUMENTS } = require(path.join(DIST, 'gold/domain/instruments'));

const EUR = INSTRUMENTS.EURUSD;
const utc = (s) => Date.parse(`${s}Z`);

test('the setting: HH:MM, anything else switches the time exit off', () => {
    assert.equal(parseFlatTime('16:50'), 1010);
    assert.equal(parseFlatTime(' 9:05 '), 545);
    assert.equal(parseFlatTime('off'), null);
    assert.equal(parseFlatTime(''), null);
    assert.equal(parseFlatTime(undefined), null);
    assert.equal(parseFlatTime('24:00'), null);
    assert.equal(parseFlatTime('16:60'), null);
});

test('flat at 16:50 New York on the opening day, in winter and in summer time', () => {
    // winter: New York = UTC-5. Opened 02:38:20 New York.
    assert.equal(scalpFlatAt(utc('2026-01-14T07:38:20'), 1010), utc('2026-01-14T21:50:00'));
    // summer: New York = UTC-4
    assert.equal(scalpFlatAt(utc('2026-07-15T06:38:20'), 1010), utc('2026-07-15T20:50:00'));
});

test('opened at or after the exit time: the next day', () => {
    assert.equal(scalpFlatAt(utc('2026-01-14T21:50:00'), 1010), utc('2026-01-15T21:50:00'));
    assert.equal(scalpFlatAt(utc('2026-01-14T23:10:00'), 1010), utc('2026-01-15T21:50:00'));
    // one minute before: the same day
    assert.equal(scalpFlatAt(utc('2026-01-14T21:49:59'), 1010), utc('2026-01-14T21:50:00'));
});

// ---- the loop: manageOpenPositions closes what is due ----
function bot({ now, position, order, settings = {}, closeFails = false }) {
    const o = Object.create(GoldAutomateService.prototype);
    const calls = { closed: [], marked: [], amended: [], told: [], errors: [], priceAsked: 0 };
    o.logger = { log() {}, warn() {}, error() {}, debug() {} };
    o.overrides = new Map(Object.entries(settings));
    o.posMgr = new Map();
    o.flatTried = new Map();
    o.runtimeEnabled = true; // the loop runs: its waiting orders are not this test's subject
    o.instruments = { profileBySymbolId: (id) => (id === 1 ? EUR : null) };
    o.ctraderService = {
        isAuthorized: true,
        activeAccountId: 1,
        getPositions: async () => ({ position: [position] }),
        closePosition: async (id, volume) => {
            if (closeFails) throw new Error('MARKET_CLOSED');
            calls.closed.push({ id, volume });
        },
        amendPositionSLTP: async (...a) => calls.amended.push(a),
        request: async () => {
            calls.priceAsked++;
            return { trendbar: [] };
        },
    };
    o.ordersService = {
        findByPositionIds: async () => [order],
        attachMeta: async (uuid, meta) => calls.marked.push({ uuid, meta }),
    };
    o.telegramService = {
        notifyOrderSuccess: async (m) => calls.told.push(m),
        notifyError: async (m) => calls.errors.push(m),
    };
    const run = async (at = now) => {
        const real = Date.now;
        Date.now = () => at;
        try {
            await o.manageOpenPositions();
        } finally {
            Date.now = real;
        }
    };
    return { o, calls, run };
}

const OPENED = utc('2026-01-14T07:38:20'); // Wednesday 02:38 New York
const pos = (over = {}) => ({
    positionId: 501,
    price: 1.1,
    stopLoss: 1.0985,
    tradeData: { symbolId: 1, tradeSide: 1, volume: 6900000, openTimestamp: OPENED },
    ...over,
});
const ord = (over = {}) => ({
    uuid: 'gold-scalp-abc',
    positionId: 501,
    strategy: 'GOLD_AI',
    mode: 'SCALP',
    price: 1.1,
    stopLoss: 1.0985,
    takeProfit: 1.1023,
    ...over,
});

test('a scalp past 16:50 New York is closed whole, marked for the ledger and reported', async () => {
    const { calls, run } = bot({ now: utc('2026-01-14T21:50:30'), position: pos(), order: ord() });
    await run();
    assert.deepEqual(calls.closed, [{ id: 501, volume: 6900000 }]);
    assert.equal(calls.marked.length, 1);
    assert.equal(calls.marked[0].uuid, 'gold-scalp-abc');
    assert.equal(calls.marked[0].meta.timeExitAt.getTime(), utc('2026-01-14T21:50:30'));
    assert.match(calls.told[0], /EURUSD.*scalp position 501 closed at its time exit \(16:50 New York\)/);
    assert.equal(calls.priceAsked, 0, 'a position that is being closed is not managed');
    assert.equal(calls.amended.length, 0);
});

test('before the exit time nothing is closed', async () => {
    const { calls, run } = bot({ now: utc('2026-01-14T21:49:30'), position: pos(), order: ord() });
    await run();
    assert.equal(calls.closed.length, 0);
    assert.equal(calls.marked.length, 0);
    assert.equal(calls.priceAsked, 1, 'break-even and trailing go on as before');
});

test('only scalp positions have a time exit', async () => {
    for (const mode of ['INTRADAY', 'SWING', 'POSITION']) {
        const { calls, run } = bot({ now: utc('2026-01-16T21:50:30'), position: pos(), order: ord({ mode }) });
        await run();
        assert.equal(calls.closed.length, 0, mode);
    }
});

test('GOLD_SCALP_FLAT_ET=off switches it off; another time moves it', async () => {
    const off = bot({ now: utc('2026-01-15T12:00:00'), position: pos(), order: ord(), settings: { GOLD_SCALP_FLAT_ET: 'off' } });
    await off.run();
    assert.equal(off.calls.closed.length, 0);
    const early = bot({ now: utc('2026-01-14T16:00:30'), position: pos(), order: ord(), settings: { GOLD_SCALP_FLAT_ET: '11:00' } });
    await early.run();
    assert.equal(early.calls.closed.length, 1);
    assert.match(early.calls.told[0], /11:00 New York/);
});

test('with the market closed it waits for the reopen instead of sending a close the broker refuses', async () => {
    // opened on Friday, the bot was down at 16:50: Saturday → nothing; Sunday after the reopen → closed
    const friday = pos({ tradeData: { symbolId: 1, tradeSide: 1, volume: 100000, openTimestamp: utc('2026-01-16T07:38:20') } });
    const { calls, run } = bot({ now: 0, position: friday, order: ord() });
    await run(utc('2026-01-17T15:00:00'));
    assert.equal(calls.closed.length, 0);
    assert.equal(calls.marked.length, 0);
    assert.equal(calls.priceAsked, 0, 'still due: not managed either');
    await run(utc('2026-01-18T22:30:00'));
    assert.equal(calls.closed.length, 1);
});

test('a refused close is tried again after five minutes and reported once', async () => {
    const { calls, run, o } = bot({ now: 0, position: pos(), order: ord(), closeFails: true });
    const t0 = utc('2026-01-14T21:50:30');
    await run(t0);
    await run(t0 + 60_000);
    await run(t0 + 4 * 60_000);
    assert.equal(calls.marked.length, 1, 'one attempt in the first five minutes');
    assert.equal(calls.errors.length, 1);
    assert.match(calls.errors[0], /past its time exit .* could not be closed: MARKET_CLOSED/);
    await run(t0 + 5 * 60_000 + 1000);
    assert.equal(calls.marked.length, 2);
    assert.equal(calls.errors.length, 1, 'not reported again');
    // once the position is gone its memory goes too
    o.ctraderService.getPositions = async () => ({ position: [] });
    await run(t0 + 6 * 60_000);
    assert.equal(o.flatTried.size, 0);
});

test('positions of other strategies and unknown symbols are left alone', async () => {
    const other = bot({ now: utc('2026-01-15T22:00:00'), position: pos(), order: ord({ strategy: 'SONIC' }) });
    await other.run();
    assert.equal(other.calls.closed.length, 0);
    const unknown = bot({ now: utc('2026-01-15T22:00:00'), position: pos({ tradeData: { symbolId: 99, tradeSide: 1, volume: 1, openTimestamp: OPENED } }), order: ord() });
    await unknown.run();
    assert.equal(unknown.calls.closed.length, 0);
});
