/**
 * The figures of the trade log (src/trades/ledger-stats.ts): wins, losses, the money, the average
 * win and loss, the profit factor, the longest runs, the deepest dip, the time a trade is held,
 * and the same split by instrument, side, mode and close reason. Pure: no broker, no database.
 *
 * Uses dist/: npx nest build && node --test test/ledger-stats.test.js
 */
const { test } = require('node:test');
const assert = require('node:assert/strict');
const path = require('path');

const { ledgerStats, CURVE_POINTS } = require(path.join(__dirname, '..', 'dist', 'trades/ledger-stats'));

const MIN = 60_000;
const T0 = Date.parse('2026-12-01T00:00:00Z');
/** a closed trade: result, opened `at` minutes after T0, held `held` minutes */
const trade = (net, at, held, over = {}) => ({
    symbol: 'EURUSD',
    side: 'BUY',
    lots: 0.1,
    openedAt: new Date(T0 + at * MIN),
    closedAt: new Date(T0 + (at + held) * MIN),
    mode: 'INTRADAY',
    closeReason: net > 0 ? 'TP' : 'SL',
    grossUsd: net + 0.5,
    commissionUsd: -0.4,
    swapUsd: -0.1,
    netUsd: net,
    ...over,
});

test('no trade: every figure is empty, nothing divides by zero', () => {
    const s = ledgerStats([]);
    assert.equal(s.closed, 0);
    assert.equal(s.win_rate, null);
    assert.equal(s.profit_factor, null);
    assert.equal(s.payoff, null);
    assert.equal(s.expectancy_usd, null);
    assert.equal(s.avg_win_usd, null);
    assert.equal(s.avg_loss_usd, null);
    assert.equal(s.best_usd, null);
    assert.equal(s.worst_usd, null);
    assert.equal(s.avg_hold_min, null);
    assert.equal(s.median_hold_min, null);
    assert.equal(s.current_streak, null);
    assert.equal(s.net_usd, 0);
    assert.equal(s.max_drawdown_usd, 0);
    assert.deepEqual(s.curve, []);
    assert.deepEqual([s.by_symbol, s.by_side, s.by_mode, s.by_reason], [[], [], [], []]);
});

test('wins, losses, breakeven and the money', () => {
    // +10, -4, +6, -2, a breakeven, +2: closed in that order
    const rows = [trade(10, 0, 30), trade(-4, 60, 60), trade(6, 120, 90), trade(-2, 200, 10), trade(0, 300, 20), trade(2, 400, 40)];
    const s = ledgerStats(rows);
    assert.deepEqual([s.closed, s.wins, s.losses, s.breakeven], [6, 3, 2, 1]);
    assert.equal(s.win_rate, 50);
    assert.equal(s.net_usd, 12);
    assert.equal(s.profit_usd, 18);
    assert.equal(s.loss_usd, -6);
    assert.equal(s.profit_factor, 3);
    assert.equal(s.avg_win_usd, 6);
    assert.equal(s.avg_loss_usd, -3);
    assert.equal(s.payoff, 2);
    assert.equal(s.expectancy_usd, 2);
    assert.equal(s.best_usd, 10);
    assert.equal(s.worst_usd, -4);
    assert.equal(s.lots, 0.6);
    // the broker's own parts add up
    assert.equal(s.gross_usd, 15);
    assert.equal(s.commission_usd, -2.4);
    assert.equal(s.swap_usd, -0.6);
});

test('no losing trade: the profit factor is not a number, the average loss is missing', () => {
    const s = ledgerStats([trade(3, 0, 10), trade(5, 20, 10)]);
    assert.equal(s.win_rate, 100);
    assert.equal(s.profit_factor, null);
    assert.equal(s.avg_loss_usd, null);
    assert.equal(s.payoff, null);
    assert.equal(s.loss_usd, 0);
    assert.equal(s.max_drawdown_usd, 0);
    // and only losses: the profit factor is 0
    const l = ledgerStats([trade(-3, 0, 10), trade(-5, 20, 10)]);
    assert.equal(l.profit_factor, 0);
    assert.equal(l.win_rate, 0);
    assert.equal(l.avg_win_usd, null);
});

test('the runs and the dip follow the order the trades closed in, not the order they came in', () => {
    // closed at 10, 20, 30, 40, 50, 60 minutes: W W L L L W
    const rows = [trade(1, 0, 10), trade(2, 10, 10), trade(-3, 20, 10), trade(-1, 30, 10), trade(-2, 40, 10), trade(4, 50, 10)];
    const shuffled = [rows[4], rows[0], rows[5], rows[2], rows[1], rows[3]];
    for (const input of [rows, shuffled]) {
        const s = ledgerStats(input);
        assert.equal(s.max_win_streak, 2);
        assert.equal(s.max_loss_streak, 3);
        assert.deepEqual(s.current_streak, { kind: 'win', n: 1 });
        // running net: 1, 3, 0, -1, -3, 1; peak 3, trough -3
        assert.equal(s.max_drawdown_usd, 6);
        assert.deepEqual(
            s.curve.map((p) => p.v),
            [1, 3, 0, -1, -3, 1],
        );
        assert.ok(s.curve.every((p, i, a) => i === 0 || p.t > a[i - 1].t));
    }
});

test('a breakeven ends a run; a log that starts with losses dips below its start', () => {
    const s = ledgerStats([trade(-2, 0, 10), trade(-1, 20, 10), trade(0, 40, 10), trade(-1, 60, 10)]);
    assert.equal(s.max_loss_streak, 2, 'the breakeven cut the run of three');
    assert.deepEqual(s.current_streak, { kind: 'loss', n: 1 });
    assert.equal(s.max_drawdown_usd, 4, 'from the start (0) to -4');
    const ends = ledgerStats([trade(2, 0, 10), trade(0, 20, 10)]);
    assert.equal(ends.current_streak, null, 'the last trade broke even');
});

test('how long a trade is held: the average and the median, in minutes', () => {
    const s = ledgerStats([trade(1, 0, 10), trade(1, 100, 20), trade(1, 200, 90)]);
    assert.equal(s.avg_hold_min, 40);
    assert.equal(s.median_hold_min, 20);
    const even = ledgerStats([trade(1, 0, 10), trade(1, 100, 30)]);
    assert.equal(even.median_hold_min, 20);
    // a trade without a close time, or one that closed before it opened, adds nothing to the hold
    const odd = ledgerStats([trade(1, 0, 10), trade(1, 50, 10, { closedAt: null }), trade(1, 100, -5)]);
    assert.equal(odd.avg_hold_min, 10);
    assert.equal(odd.closed, 3);
});

test('the same figures by instrument, side, mode and what closed the trade', () => {
    const rows = [
        trade(5, 0, 10, { symbol: 'XAUUSD', side: 'SELL', mode: 'INTRADAY', closeReason: 'TP' }),
        trade(-2, 20, 10, { symbol: 'XAUUSD', side: 'BUY', mode: 'SWING', closeReason: 'SL' }),
        trade(3, 40, 10, { symbol: 'EURUSD', side: 'BUY', mode: 'swing', closeReason: 'REVIEW' }),
        trade(-1, 60, 10, { symbol: 'EURUSD', side: 'BUY', mode: null, closeReason: null }),
        trade(-4, 80, 10, { symbol: 'EURUSD', side: 'BUY', mode: undefined, closeReason: undefined }),
    ];
    const s = ledgerStats(rows);
    const g = (list, key) => list.find((x) => x.key === key);
    // the one with the most trades first
    assert.deepEqual(s.by_symbol.map((x) => x.key), ['EURUSD', 'XAUUSD']);
    assert.deepEqual(g(s.by_symbol, 'EURUSD'), { key: 'EURUSD', closed: 3, wins: 1, losses: 2, win_rate: 33.3, net_usd: -2 });
    assert.deepEqual(g(s.by_symbol, 'XAUUSD'), { key: 'XAUUSD', closed: 2, wins: 1, losses: 1, win_rate: 50, net_usd: 3 });
    assert.deepEqual(g(s.by_side, 'BUY'), { key: 'BUY', closed: 4, wins: 1, losses: 3, win_rate: 25, net_usd: -4 });
    assert.deepEqual(g(s.by_side, 'SELL'), { key: 'SELL', closed: 1, wins: 1, losses: 0, win_rate: 100, net_usd: 5 });
    // a mode is read in lower case, and a trade with none is "none"; as many trades: the better result first
    assert.deepEqual(s.by_mode.map((x) => [x.key, x.closed]), [['swing', 2], ['none', 2], ['intraday', 1]]);
    assert.deepEqual(s.by_reason.map((x) => [x.key, x.closed]), [['unknown', 2], ['TP', 1], ['REVIEW', 1], ['SL', 1]]);
    // every split adds up to the whole
    for (const list of [s.by_symbol, s.by_side, s.by_mode, s.by_reason]) {
        assert.equal(list.reduce((n, x) => n + x.closed, 0), s.closed);
        assert.equal(Math.round(list.reduce((n, x) => n + x.net_usd, 0) * 100) / 100, s.net_usd);
    }
});

test('a long log gives a curve of at most CURVE_POINTS, first and last kept, ending on the net', () => {
    const rows = Array.from({ length: 1000 }, (_, i) => trade(i % 3 === 0 ? -1 : 1, i * 10, 5));
    const s = ledgerStats(rows);
    assert.equal(s.closed, 1000);
    assert.equal(s.curve.length, CURVE_POINTS);
    assert.equal(s.curve[0].v, -1, 'the first close');
    assert.equal(s.curve.at(-1).v, s.net_usd, 'the last point is the net');
    assert.ok(s.curve.every((p, i, a) => i === 0 || p.t >= a[i - 1].t));
    // a short log is not thinned
    assert.equal(ledgerStats(rows.slice(0, 5)).curve.length, 5);
});

test('rounding: money to the cent, rates to one decimal', () => {
    const s = ledgerStats([trade(0.333, 0, 10), trade(0.333, 20, 10), trade(-0.111, 40, 10)]);
    assert.equal(s.net_usd, 0.56);
    assert.equal(s.win_rate, 66.7);
    assert.equal(s.avg_win_usd, 0.33);
    assert.equal(s.profit_factor, 6);
});
