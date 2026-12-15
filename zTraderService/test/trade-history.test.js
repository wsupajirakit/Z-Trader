/**
 * The trade analytics (Trades page, "Analytics"): one row per closing deal of every instrument the
 * bot has a profile for, each under its own instrument, with the time it was really held and what
 * closed it, and the sums in total and per instrument.
 *
 * Uses dist/ (no broker, no network, no Mongo): npm run build:api && node --test test/trade-history.test.js
 */
const { test } = require('node:test');
const assert = require('node:assert/strict');
const path = require('path');

const { buildRows, summarize, aggregate, exitKind, openedAtByPosition } = require(
    path.join(__dirname, '..', 'dist', 'gold/records/history-rows'),
);
const { INSTRUMENTS } = require(path.join(__dirname, '..', 'dist', 'gold/domain/instruments'));

const SYMBOL_ID = { 41: 'XAUUSD', 1: 'EURUSD', 4: 'USDJPY' };
const profileOf = (id) => (SYMBOL_ID[id] ? INSTRUMENTS[SYMBOL_ID[id]] : null);
const T0 = Date.parse('2026-12-14T15:48:15.000Z');
const HOUR = 3_600_000;

// deals as the broker lists them: an opening deal, and a closing deal with its detail
const open = (positionId, symbolId, ts, side) => ({ positionId, symbolId, executionTimestamp: ts, tradeSide: side });
const close = (positionId, symbolId, ts, closingSide, o) => ({
    positionId,
    symbolId,
    executionTimestamp: ts,
    tradeSide: closingSide,
    volume: o.volume,
    executionPrice: o.price,
    moneyDigits: 2,
    closePositionDetail: { entryPrice: o.entry, grossProfit: o.gross, commission: o.commission ?? 0, swap: o.swap ?? 0 },
});

const DEALS = [
    // gold sell 0.01, held 12 h 58 min, closed by a trade review
    open(501, 41, T0, 2),
    close(501, 41, T0 + 12 * HOUR + 58 * 60_000, 1, { volume: 100, price: 3697.96, entry: 3672.75, gross: -2521, commission: -22, swap: 36 }),
    // EURUSD buy 0.04, held 2 h 14 min, closed at its target
    open(502, 1, T0 + HOUR, 1),
    close(502, 1, T0 + 3 * HOUR + 14 * 60_000, 2, { volume: 400000, price: 1.08797, entry: 1.08542, gross: 1020, commission: -36 }),
    // USDJPY sell, opened before the period that was read: only its close is in the list
    close(503, 4, T0 + 5 * HOUR, 1, { volume: 200000, price: 151.42, entry: 151.25, gross: -225, commission: -12 }),
    // a symbol the bot has no profile for
    open(504, 999, T0, 1),
    close(504, 999, T0 + HOUR, 2, { volume: 100000, price: 1, entry: 1, gross: 500 }),
];
const ORDERS = new Map([
    [501, { strategy: 'GOLD_AI', playbookRef: 'intraday #2', stopLoss: 3703.3, takeProfit: 3608.77, reviewCloseAt: new Date(T0 + 12 * HOUR + 58 * 60_000 - 800), riskProfile: 'Strategy test · $150' }],
    [502, { strategy: 'GOLD_AI', playbookRef: 'intraday #2', stopLoss: 1.08372, takeProfit: 1.08797 }],
]);
const build = (only) =>
    buildRows({
        deals: DEALS,
        profileOf,
        orderOf: (id) => ORDERS.get(id),
        trendAt: (instrument) => (instrument === 'XAUUSD' ? 'UP' : instrument === 'EURUSD' ? 'UP' : 'n/a'),
        only,
    });

test('every instrument with a profile is in the analytics, each trade under its own instrument', () => {
    const { rows, skipped } = build(null);
    assert.deepEqual(
        rows.map((r) => r.instrument),
        ['XAUUSD', 'USDJPY', 'EURUSD'],
        'newest close first',
    );
    assert.equal(skipped, 1, 'the deal on a symbol without a profile is counted, not shown');
    const gold = rows[0];
    assert.equal(gold.side, 'SELL');
    assert.equal(gold.lots, 0.01);
    assert.equal(gold.net_usd, -25.07);
    assert.equal(gold.gross_usd, -25.21);
    const eur = rows[2];
    assert.equal(eur.side, 'BUY');
    assert.equal(eur.lots, 0.04);
    assert.equal(eur.net_usd, 9.84);
    // one instrument alone, as the machine API asks by default
    assert.deepEqual(build('EURUSD').rows.map((r) => r.position_id), [502]);
});

test('the time held runs from the opening deal to the close; without the opening deal it is not guessed', () => {
    const { rows } = build(null);
    const by = Object.fromEntries(rows.map((r) => [r.position_id, r]));
    assert.equal(by[501].hold_min, 12 * 60 + 58);
    assert.equal(by[502].hold_min, 2 * 60 + 14);
    assert.equal(by[503].hold_min, null);
    // the trend is read when the position was opened: unknown when the opening is unknown
    assert.equal(by[501].h4_trend, 'UP');
    assert.equal(by[501].with_trend, false, 'a sell against a rising 4h');
    assert.equal(by[502].with_trend, true);
    assert.equal(by[503].h4_trend, 'n/a');
    assert.equal(by[503].with_trend, null);
    assert.equal(openedAtByPosition(DEALS).get(501), T0);
});

test('what closed it: a review or a time exit of the bot, the stop, the target, something else, or unknown', () => {
    const { rows } = build(null);
    const by = Object.fromEntries(rows.map((r) => [r.position_id, r]));
    assert.equal(by[501].exit_kind, 'REVIEW');
    assert.equal(by[502].exit_kind, 'TP');
    assert.equal(by[503].exit_kind, 'n/a', 'no order record of the bot');
    const order = { stopLoss: 1.08372, takeProfit: 1.08797 };
    assert.equal(exitKind(order, 1.0837, T0, 0.0001), 'SL');
    assert.equal(exitKind(order, 1.086, T0, 0.0001), 'other');
    assert.equal(exitKind({ ...order, timeExitAt: new Date(T0 - 30_000) }, 1.086, T0, 0.0001), 'TIME');
    // a mark from ten minutes before is somebody else's close
    assert.equal(exitKind({ ...order, reviewCloseAt: new Date(T0 - 600_000) }, 1.086, T0, 0.0001), 'other');
    assert.equal(exitKind({}, 1.086, T0, 0.0001), 'n/a');
});

test('with the ledger: a market close is MANUAL, and a stop that was moved is named by what moved it', () => {
    // EURUSD sell from 1.0747: first stop 20 pips above, target 40 pips under
    const order = { strategy: 'GOLD_AI', stopLoss: 1.0767, takeProfit: 1.0707 };
    const at = (px, ledger, o = order) => exitKind(o, px, T0, 0.0001, { entry: 1.0747, side: 'SELL', ledger });
    // a market close the bot did not ask for, wherever the price was
    assert.equal(at(1.0741, 'MANUAL'), 'MANUAL');
    assert.equal(at(1.0707, 'MANUAL'), 'MANUAL', 'by hand at the target is still by hand');
    // the stop order filled at the first stop, the target order at the target
    assert.equal(at(1.0767, 'SL'), 'SL');
    assert.equal(at(1.0707, 'TP'), 'TP');
    // +1R was reached, the stop went to entry +0.1R (2 pips in profit) and the price came back to it
    assert.equal(at(1.0745, 'SL'), 'LOCK');
    // the trail follows 0.75R behind the price from +1.5R: never nearer than 15 pips in profit
    assert.equal(at(1.0729, 'SL'), 'TRAIL');
    // a stop a trade review moved closer: the last one that was really applied
    const reviewed = {
        ...order,
        reviews: [
            { action: 'HOLD', applied: false, new_stop: null },
            { action: 'TIGHTEN', applied: true, new_stop: 1.0757 },
            { action: 'TIGHTEN', applied: false, new_stop: 1.0752 }, // advise: nothing was changed
        ],
    };
    assert.equal(at(1.0757, 'SL', reviewed), 'TIGHTENED');
    // a stop order that filled where nothing on record put it
    assert.equal(at(1.0757, 'SL'), 'MOVED');
    // not the bot's management: no lock and no trail to name
    assert.equal(at(1.0745, 'SL', { ...order, strategy: 'SONIC' }), 'MOVED');
    assert.equal(at(1.0729, 'SL', { ...order, strategy: 'SONIC' }), 'MOVED');
    // without the ledger nothing is guessed
    assert.equal(at(1.0745, undefined), 'other');
    assert.equal(at(1.0729, null), 'other');
    assert.equal(at(1.0767, undefined), 'SL', 'the first stop and the target are still read from the price');
    // the bot's own marks come first
    assert.equal(at(1.0741, 'REVIEW', { ...order, reviewCloseAt: new Date(T0 - 800) }), 'REVIEW');

    // through the rows: the entry and the side are the deal's, the reason is the ledger's
    const rows = (closedBy) =>
        buildRows({
            deals: [
                open(601, 1, T0, 2),
                close(601, 1, T0 + HOUR, 1, { volume: 800000, price: 1.0745, entry: 1.0747, gross: 160 }),
            ],
            profileOf,
            orderOf: () => order,
            trendAt: () => 'n/a',
            closedBy,
        }).rows;
    assert.equal(rows((id) => (id === 601 ? 'SL' : undefined))[0].exit_kind, 'LOCK');
    assert.equal(rows(undefined)[0].exit_kind, 'other');
});

test('the sums: in total, per instrument, per side, with and against the 4h trend', () => {
    const s = summarize(build(null).rows);
    assert.deepEqual(s.summary, { trades: 3, wins: 1, losses: 2, winrate: 33, net_usd: -17.6 });
    assert.deepEqual(Object.keys(s.by_instrument).sort(), ['EURUSD', 'USDJPY', 'XAUUSD']);
    assert.deepEqual(s.by_instrument.XAUUSD, { trades: 1, wins: 0, losses: 1, winrate: 0, net_usd: -25.07 });
    assert.deepEqual(s.by_instrument.EURUSD, { trades: 1, wins: 1, losses: 0, winrate: 100, net_usd: 9.84 });
    assert.equal(s.by_side.SELL.trades, 2);
    assert.equal(s.with_h4_trend.trades, 1);
    assert.equal(s.against_h4_trend.trades, 1);
    assert.equal(s.by_strategy.unknown.trades, 1);
    assert.deepEqual(aggregate([]), { trades: 0, wins: 0, losses: 0, winrate: 0, net_usd: 0 });
});
