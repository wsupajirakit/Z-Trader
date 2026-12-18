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

// ---- more than luck? ----
const { tUpperTail, luckOf, usdSide } = require(path.join(__dirname, '..', 'dist', 'trades/ledger-stats'));

test("Student's t, upper tail: the values of the printed tables", () => {
    const near = (a, b, tol = 0.0006) => assert.ok(Math.abs(a - b) <= tol, `${a} against ${b}`);
    near(tUpperTail(0, 12), 0.5);
    near(tUpperTail(1.782, 12), 0.05);
    near(tUpperTail(2.179, 12), 0.025);
    near(tUpperTail(3.055, 12), 0.005);
    near(tUpperTail(6.314, 1), 0.05);
    near(tUpperTail(2.132, 4), 0.05);
    near(tUpperTail(2.92, 2), 0.05);
    near(tUpperTail(1.645, 100000), 0.05);
    near(tUpperTail(1.96, 100000), 0.025);
    // the other side mirrors it
    near(tUpperTail(-1.782, 12), 0.95);
    near(tUpperTail(-2.179, 12) + tUpperTail(2.179, 12), 1, 1e-9);
    // far out it goes to nothing, and never leaves 0..1
    for (const [t, df] of [[50, 3], [-50, 3], [0.001, 2], [8, 200]]) {
        const p = tUpperTail(t, df);
        assert.ok(p >= 0 && p <= 1 && Number.isFinite(p), `${t} ${df}: ${p}`);
    }
    assert.ok(tUpperTail(50, 30) < 1e-12);
});

test('the test itself: the mean of a list of day results against zero', () => {
    // 1..5: mean 3, spread 1.5811, t = 3 / (1.5811 / sqrt 5) = 4.24, four degrees of freedom
    const a = luckOf([1, 2, 3, 4, 5]);
    assert.equal(a.days, 5);
    assert.equal(a.t, 4.24);
    assert.ok(Math.abs(a.p - 0.0066) < 0.0005, String(a.p));
    assert.equal(a.days_needed, 3, 'a mean of 1.9 spreads: three results reach 5% (t 3.29 against 2.92), two do not');
    // the same as losses: the other tail, and no number of days makes a loss a profit
    const b = luckOf([-1, -2, -3, -4, -5]);
    assert.equal(b.t, -4.24);
    assert.ok(Math.abs(b.p - 0.9934) < 0.0005, String(b.p));
    assert.equal(b.days_needed, null);
    // a mean of 1 with a spread of 10: a long run, (1.645 x 10 / 1)^2 = 270.6, and a little more for the t
    const wide = [];
    for (let i = 0; i < 50; i++) wide.push(1 + (i % 2 ? 10 : -10) * Math.sqrt(49 / 50));
    const need = luckOf(wide).days_needed;
    assert.ok(need >= 271 && need <= 274, String(need));
    // nothing to test: one day, none, or every day the same
    assert.deepEqual(luckOf([]), { days: 0, t: null, p: null, days_needed: null });
    assert.deepEqual(luckOf([5]), { days: 1, t: null, p: null, days_needed: null });
    assert.deepEqual(luckOf([3, 3, 3]), { days: 3, t: null, p: null, days_needed: null });
});

test('more than luck is asked by day, not by trade: ten trades of one move are not ten results', () => {
    // the owner's own stretch of 14-16 Dec 2026: ten trades, eight winners, +110.73, on three opening days
    const DAY = 1440;
    const day1 = [15.22, 0.27, 34.5, 9.34, 4.42, 9.36].map((n, i) => trade(n, i * 10, 30, { symbol: 'EURUSD', side: 'SELL' }));
    const day2 = [trade(-0.64, DAY + 10, 30, { symbol: 'GBPUSD', side: 'SELL' })];
    const day3 = [-2.36, 29.32, 11.3].map((n, i) => trade(n, 2 * DAY + i * 10, 30, { symbol: i ? 'EURUSD' : 'USDJPY', side: i ? 'SELL' : 'BUY' }));
    const s = ledgerStats([...day1, ...day2, ...day3]);
    assert.equal(s.closed, 10);
    assert.equal(s.net_usd, 110.73);
    // three days: +73.11, -0.64, +38.26
    assert.equal(s.luck.days, 3);
    assert.equal(s.luck.t, 1.73);
    assert.ok(s.luck.p > 0.1 && s.luck.p < 0.12, `by day it is about 11%: ${s.luck.p}`);
    assert.equal(s.luck.days_needed, 5, 'at this mean and spread: five days (t 2.24 against 2.13), not the three there are');
    // trade by trade the same money would have looked like 1%: that is what counting by day guards against
    const naive = luckOf([15.22, 0.27, 34.5, 9.34, 4.42, 9.36, -0.64, -2.36, 29.32, 11.3]);
    assert.ok(naive.p < 0.011, String(naive.p));
    // and every one of the ten is the same bet on the dollar
    assert.deepEqual(s.one_bet, { side: 'long USD', trades: 10, share: 100 });
});

test('which way a trade bets on the dollar', () => {
    assert.equal(usdSide('EURUSD', 'SELL'), 'long USD');
    assert.equal(usdSide('EURUSD', 'BUY'), 'short USD');
    assert.equal(usdSide('USDJPY', 'BUY'), 'long USD');
    assert.equal(usdSide('USDJPY', 'SELL'), 'short USD');
    assert.equal(usdSide('XAUUSD', 'SELL'), 'long USD', 'gold is priced in dollars');
    assert.equal(usdSide('eurusd', 'SELL'), 'long USD');
    // no dollar in it, or not a pair
    for (const sym of ['EURJPY', 'EURGBP', '#3', 'US500', 'DE40', 'USTEC', '']) assert.equal(usdSide(sym, 'BUY'), null, sym);
    // the lean of a mixed set, and none at all
    const mixed = ledgerStats([
        trade(1, 0, 10, { symbol: 'EURUSD', side: 'BUY' }),
        trade(1, 10, 10, { symbol: 'USDJPY', side: 'SELL' }),
        trade(1, 20, 10, { symbol: 'GBPUSD', side: 'SELL' }),
        trade(1, 30, 10, { symbol: 'EURJPY', side: 'BUY' }),
    ]);
    assert.deepEqual(mixed.one_bet, { side: 'short USD', trades: 2, share: 50 });
    assert.equal(ledgerStats([trade(1, 0, 10, { symbol: 'EURJPY' })]).one_bet, null);
    assert.equal(ledgerStats([]).one_bet, null);
    assert.deepEqual(ledgerStats([]).luck, { days: 0, t: null, p: null, days_needed: null });
});
