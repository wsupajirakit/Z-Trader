/**
 * The trade journal: the line written to the log when a position opens and the one when it closes
 * say what was opened, where the stop and the target are, which rule and intraday session it
 * belongs to, what closed it, at what price and with what result.
 *
 * Uses dist/ (no broker, no network, no Mongo): npm run build:api && node --test test/trade-journal.test.js
 */
const { test } = require('node:test');
const assert = require('node:assert/strict');
const path = require('path');

const { openLine, closeLine, heldText } = require(path.join(__dirname, '..', 'dist', 'trades/trade-journal'));

const PIP = 0.0001;
const SESSION = 'session New York open (09:10–12:00 New York, breaks the 03:00–09:00 New York range)';
const OPEN = {
    positionId: 77, symbol: 'EURUSD', side: 'BUY', lots: 0.04, digits: 5, entry: 1.08542,
    stopLoss: 1.08372, takeProfit: 1.08797, openedAt: '2026-12-14T14:20:00.000Z', mode: 'INTRADAY',
};
const ORDER = { playbook: 'intraday #2', sl: 1.08372, tp: 1.08797, session: 'new-york-open' };

test('the opening line: what, where the stop and target are, which rule and session', () => {
    assert.equal(
        openLine(OPEN, ORDER, PIP),
        `OPENED EURUSD BUY 0.04 lot at 1.08542 · SL 1.08372 (17.0 pips) · TP 1.08797 (25.5 pips, 1.50R) · intraday #2 · ${SESSION} · position 77`,
    );
    // the broker has not reported the levels yet: the ones the order was sent with are used
    const bare = { ...OPEN, stopLoss: undefined, takeProfit: undefined };
    assert.match(openLine(bare, ORDER, PIP), /SL 1\.08372 \(17\.0 pips\) · TP 1\.08797/);
    // London open is named like any other session; a record without a session leaves it out
    assert.match(openLine(OPEN, { ...ORDER, session: 'london' }, PIP), /session London open \(02:30–07:00 New York, breaks the Asian range\)/);
    assert.equal(openLine(OPEN, { ...ORDER, session: null }, PIP).includes('session'), false);
});

test('a position the bot has no order record of says so, and one without levels says none', () => {
    const line = openLine({ ...OPEN, stopLoss: undefined, takeProfit: undefined }, null, PIP);
    assert.equal(
        line,
        'OPENED EURUSD BUY 0.04 lot at 1.08542 · SL none · TP none · no order record of the bot (opened by hand or by another program) · position 77',
    );
});

test('the closing line: what closed it, the move in pips and in R, the money, how long, a stop that was moved', () => {
    const closed = {
        ...OPEN, stopLoss: 1.08542, closedAt: '2026-12-14T16:34:00.000Z', closePrice: 1.08797, closeReason: 'TP',
        grossUsd: 10.2, commissionUsd: -0.36, swapUsd: 0, netUsd: 9.84,
    };
    assert.equal(
        closeLine(closed, ORDER, PIP),
        'CLOSED EURUSD BUY 0.04 lot at 1.08797 at its take-profit · entry 1.08542 · +25.5 pips (+1.50R of the stop it was sent with) · ' +
            'net +9.84 USD (gross +10.20, commission -0.36, swap +0.00) · held 2 h 14 min · ' +
            `stop at the close 1.08542 (sent with 1.08372: moved while it ran) · target 1.08797 · intraday #2 · ${SESSION} · position 77`,
    );
});

test('a loss at the stop, a sell, and a close whose cause is not known', () => {
    const sell = {
        positionId: 78, symbol: 'USDJPY', side: 'SELL', lots: 0.02, digits: 3, entry: 151.25, stopLoss: 151.42, takeProfit: 150.995,
        openedAt: '2026-12-14T07:40:00.000Z', closedAt: '2026-12-14T08:05:00.000Z', closePrice: 151.42, closeReason: 'SL',
        grossUsd: -2.25, commissionUsd: -0.12, swapUsd: 0, netUsd: -2.37, mode: 'INTRADAY',
    };
    const line = closeLine(sell, { playbook: 'intraday #2', sl: 151.42, tp: 150.995, session: 'london' }, 0.01);
    assert.match(line, /^CLOSED USDJPY SELL 0\.02 lot at 151\.420 at its stop-loss · entry 151\.250 · -17\.0 pips \(-1\.00R of the stop it was sent with\)/);
    assert.match(line, /net -2\.37 USD \(gross -2\.25, commission -0\.12, swap \+0\.00\) · held 25 min · stop at the close 151\.420 · target 150\.995/);
    assert.equal(line.includes('moved while it ran'), false);
    // read back without the closing order, and without an order record: no R, no rule
    const unknown = closeLine({ ...sell, closeReason: undefined }, null, 0.01);
    assert.match(unknown, /at 151\.420 \(what closed it is not known\) · entry 151\.250 · -17\.0 pips · net/);
    assert.match(unknown, /no order record of the bot/);
});

test('how long a trade was held, in words', () => {
    assert.equal(heldText(40_000), '1 min');
    assert.equal(heldText(59 * 60_000), '59 min');
    assert.equal(heldText(134 * 60_000), '2 h 14 min');
    assert.equal(heldText(50 * 3_600_000), '2 d 2 h');
});

test('a close by a trade review says which trigger fired and what the AI answered', () => {
    const closed = {
        positionId: 91, symbol: 'XAUUSD', side: 'SELL', lots: 0.01, digits: 2, entry: 3672.75, stopLoss: 3703.3, takeProfit: 3608.77,
        openedAt: '2026-12-14T15:48:15.000Z', closedAt: '2026-12-15T04:46:35.000Z', closePrice: 3697.96, closeReason: 'REVIEW',
        grossUsd: -25.21, commissionUsd: -0.22, swapUsd: 0.36, netUsd: -25.07, mode: 'INTRADAY',
    };
    const review = {
        why: 'the open result is -0.83R, 0.17R from the first stop, which has not been moved',
        confidence: 7,
        reason: 'The break has failed: price is back inside the range',
    };
    const line = closeLine(closed, { ...ORDER, sl: 3703.3, tp: 3608.77, review }, 0.1);
    assert.match(
        line,
        /^CLOSED XAUUSD SELL 0\.01 lot at 3697\.96 by a trade review \(asked because the open result is -0\.83R, 0\.17R from the first stop, which has not been moved; AI 7\/10: The break has failed: price is back inside the range\) · entry 3672\.75 · -252\.1 pips \(-0\.83R of the stop it was sent with\)/,
    );
    // no stored review (a record from before it was kept): the line still says a review closed it
    assert.match(closeLine(closed, { ...ORDER, sl: 3703.3 }, 0.1), /by a trade review · entry 3672\.75/);
    // the review is quoted only for a close the review made: a later stop-out does not repeat it
    assert.equal(closeLine({ ...closed, closeReason: 'SL' }, { ...ORDER, review }, 0.1).includes('asked because'), false);
});
