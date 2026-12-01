/**
 * The overnight swap of an instrument, read from the broker's symbol details and only logged
 * (domain/swap.ts). Decoded messages give numbers as doubles and enums as numbers.
 *
 * Uses dist/: npm run build:api && node --test test/swap-rates.test.js
 */
const { test } = require('node:test');
const assert = require('node:assert/strict');
const path = require('path');

const DIST = path.join(__dirname, '..', 'dist');
const { readSwap, swapCost, SWAP_NIGHTS } = require(path.join(DIST, 'gold/domain/swap'));
const { GoldInstrumentService } = require(path.join(DIST, 'gold/gold-instrument.service'));

test('swap is read as the broker reports it: sign, size, unit and the triple day', () => {
    assert.deepEqual(readSwap({ swapLong: 0.84, swapShort: -1.7, swapCalculationType: 0, swapRollover3Days: 3 }), {
        long: 0.84,
        short: -1.7,
        unit: 'pips',
        tripleDay: 3,
    });
    assert.equal(readSwap({ swapLong: -4.9, swapShort: 1.2, swapCalculationType: 1 }).unit, 'percent');
    assert.equal(readSwap({ swapLong: -4.9, swapShort: 1.2, swapCalculationType: 'PERCENTAGE' }).unit, 'percent');
    assert.equal(readSwap({ swapLong: 1, swapShort: 2 }).tripleDay, null);
});

test('no swap fields = nothing to report', () => {
    assert.equal(readSwap({ digits: 5 }), null);
    assert.equal(readSwap(null), null);
    assert.equal(readSwap(undefined), null);
});

test('the instrument service keeps the swap of each instrument it checked and logs it', async () => {
    const s = Object.create(GoldInstrumentService.prototype);
    const lines = [];
    s.logger = { log: (m) => lines.push(m), warn() {}, error() {} };
    s.swaps = new Map();
    s.idCache = new Map([['USDJPY', 4]]);
    s.ctraderService = {
        getSymbolById: async () => ({ symbol: [{ digits: 3, swapLong: 0.84, swapShort: -1.7, swapCalculationType: 0, swapRollover3Days: 3 }] }),
    };
    await s.verifyDigits();
    assert.deepEqual(s.swapOf('USDJPY'), { long: 0.84, short: -1.7, unit: 'pips', tripleDay: 3 });
    assert.equal(s.swapOf('EURUSD'), null);
    assert.ok(lines.some((l) => /swap for USDJPY: long 0\.84 \/ short -1\.7 pips per night/.test(l)));
});

// ---- what holding a side costs, as a share of the rule's stop ----
const JPY = { long: 0.84, short: -1.7, unit: 'pips', tripleDay: 3 };

test('a negative rate is a cost, a positive one income; both in pips and in R of the stop', () => {
    // USDJPY short, stop 83 pips away, held 7 nights: 1.7 x 7 = 11.9 pips = 0.14R
    const short = swapCost(JPY, 'SELL', 159.0, 159.83, 0.01, 7);
    assert.ok(Math.abs(short.pips - 11.9) < 1e-9);
    assert.ok(Math.abs(short.costR - 11.9 / 83) < 1e-9);
    const long = swapCost(JPY, 'BUY', 159.0, 158.17, 0.01, 7);
    assert.ok(Math.abs(long.pips + 5.88) < 1e-9, 'income is a negative cost');
    assert.ok(long.costR < 0);
});

test('a rate given in percent a year is turned into price per night', () => {
    // gold long at -4.9% a year on 4,400: 0.59 a night, 5.9 pips of 0.1
    const c = swapCost({ long: -4.9, short: 1.2, unit: 'percent', tripleDay: null }, 'BUY', 4400, 4360, 0.1, 1);
    assert.ok(Math.abs(c.pips - (0.049 * 4400) / 365 / 0.1) < 1e-9);
    assert.ok(Math.abs(c.costR - (0.049 * 4400) / 365 / 40) < 1e-9);
});

test('a rate nobody reported, or one no swap could have, judges nothing', () => {
    assert.equal(swapCost(null, 'BUY', 1.1, 1.09, 0.0001, 7), null);
    // 8.4 "pips" a night on USDJPY would be 19% a year: the unit was misread
    assert.equal(swapCost({ long: 8.4, short: -17, unit: 'pips', tripleDay: null }, 'SELL', 159, 159.83, 0.01, 7), null);
    assert.equal(swapCost(JPY, 'SELL', 159, 159, 0.01, 7), null, 'no stop distance');
});

test('only swing and position trades are held through swap nights', () => {
    assert.equal(SWAP_NIGHTS.swing, 7);
    assert.equal(SWAP_NIGHTS.position, 20);
    assert.equal(SWAP_NIGHTS.scalp, undefined);
    assert.equal(SWAP_NIGHTS.intraday, undefined);
});
