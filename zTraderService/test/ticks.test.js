/**
 * Live bid/ask from cTrader spot events. An event carries only the side that changed and a decoded
 * event gives the other side as 0. The bot stored `ask || bid`: a zero spread whenever only the bid
 * moved (65% of EURUSD rounds in the November archive), and an event with only the ask was dropped.
 *
 * Uses dist/: npm run build:api && node --test test/ticks.test.js
 */
const { test } = require('node:test');
const assert = require('node:assert/strict');
const path = require('path');

const DIST = path.join(__dirname, '..', 'dist');
const { mergeTick } = require(path.join(DIST, 'gold/domain/ticks'));
const { GoldAutomateService } = require(path.join(DIST, 'gold/gold-automate.service'));
const { INSTRUMENTS } = require(path.join(DIST, 'gold/domain/instruments'));

test('the side that did not change keeps its last value', () => {
    const first = mergeTick(null, 1.1, 1.10002, 1);
    assert.deepEqual(first, { bid: 1.1, ask: 1.10002, at: 1 });
    assert.deepEqual(mergeTick(first, 1.10001, 0, 2), { bid: 1.10001, ask: 1.10002, at: 2 });
    assert.deepEqual(mergeTick(first, 0, 1.10005, 3), { bid: 1.1, ask: 1.10005, at: 3 });
});

test('no bid yet = no price; no ask yet = the bid on both sides', () => {
    assert.equal(mergeTick(null, 0, 1.1, 1), null);
    assert.deepEqual(mergeTick(null, 1.1, 0, 1), { bid: 1.1, ask: 1.1, at: 1 });
    assert.equal(mergeTick(null, 0, 0, 1), null);
    const prev = { bid: 1.1, ask: 1.1001, at: 1 };
    assert.equal(mergeTick(prev, 0, 0, 2), prev, 'an empty event changes nothing, not even the time');
});

test('a kept side never leaves the book crossed', () => {
    const prev = { bid: 1.1, ask: 1.10002, at: 1 };
    assert.deepEqual(mergeTick(prev, 1.1001, 0, 2), { bid: 1.1001, ask: 1.1001, at: 2 }, 'bid jumped over the old ask');
    assert.deepEqual(mergeTick(prev, 0, 1.0999, 2), { bid: 1.0999, ask: 1.0999, at: 2 }, 'ask fell under the old bid');
    assert.deepEqual(mergeTick(prev, 1.2, 1.2001, 2), { bid: 1.2, ask: 1.2001, at: 2 }, 'both sides given: taken as they are');
});

test('onSpot keeps the ask when an event carries only the bid', () => {
    const o = Object.create(GoldAutomateService.prototype);
    o.ticks = new Map();
    o.instruments = { profileBySymbolId: (id) => (id === 1 ? INSTRUMENTS.EURUSD : null) };
    o.onSpot({ symbolId: 1, bid: 110000, ask: 110002 });
    o.onSpot({ symbolId: 1, bid: 110001, ask: 0 });
    const tk = o.getLastTick(INSTRUMENTS.EURUSD);
    assert.equal(tk.bid, 1.10001);
    assert.equal(tk.ask, 1.10002);
    o.onSpot({ symbolId: 99, bid: 5, ask: 6 }); // unknown symbol: ignored
    assert.equal(o.ticks.size, 1);
});
