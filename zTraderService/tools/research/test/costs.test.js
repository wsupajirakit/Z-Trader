'use strict';
// lib/costs.js: the seed cost table. These tests pin the seed values of the specification; when
// the research note refines a value, update the table here in the same change.

const test = require('node:test');
const assert = require('node:assert/strict');
const { utc, seqBars, near, exitSpec } = require('./helpers');
const { COSTS, costFor } = require('../lib/costs');

// [class, seed spread in price units]
const SEEDS = {
    EURUSD: ['fx', 0.00002],
    GBPUSD: ['fx', 0.00003],
    USDJPY: ['fx', 0.003],
    AUDUSD: ['fx', 0.00003],
    NZDUSD: ['fx', 0.00005],
    USDCAD: ['fx', 0.00004],
    USDCHF: ['fx', 0.00004],
    EURGBP: ['fx', 0.00004],
    EURJPY: ['fx', 0.006],
    GBPJPY: ['fx', 0.010],
    AUDJPY: ['fx', 0.006],
    CADJPY: ['fx', 0.008],
    EURCHF: ['fx', 0.00005],
    AUDNZD: ['fx', 0.00008],
    EURAUD: ['fx', 0.00008],
    GBPAUD: ['fx', 0.00012],
    XAUUSD: ['metal', 0.15],
    XAGUSD: ['metal', 0.02],
    XTIUSD: ['energy', 0.03],
    XBRUSD: ['energy', 0.03],
    US500: ['index', 0.5],
    USTEC: ['index', 1.5],
    US30: ['index', 2.0],
    US2000: ['index', 0.5],
    DE40: ['index', 1.5],
    UK100: ['index', 1.5],
    JP225: ['index', 8],
    AUS200: ['index', 1.5],
    HK50: ['index', 8],
    BTCUSD: ['crypto', 25],
    ETHUSD: ['crypto', 2.5],
};

const COMMISSION = { fx: 0.00006, metal: 0.00006, index: 0, energy: 0, crypto: 0 };
const FINANCING = {
    fx: { long: 0.02, short: 0.02 },
    metal: { long: 0.02, short: 0.02 },
    index: { long: 0.07, short: 0.02 },
    energy: { long: 0.07, short: 0.02 },
    crypto: { long: 0.20, short: 0.10 },
};

test('COSTS lists all 31 instruments with their seed class and spread', () => {
    assert.equal(Object.keys(SEEDS).length, 31);
    for (const [sym, [cls, spread]] of Object.entries(SEEDS)) {
        assert.ok(COSTS[sym], `${sym} is in COSTS`);
        assert.equal(COSTS[sym].cls, cls, `${sym} class`);
        assert.equal(COSTS[sym].spread, spread, `${sym} spread`);
    }
});

test('COSTS commission: 0.00006 of the entry price for fx and metal, 0 for index, energy and crypto', () => {
    for (const [sym, [cls]] of Object.entries(SEEDS)) {
        assert.equal(COSTS[sym].commission, COMMISSION[cls], `${sym} commission`);
    }
});

test('COSTS financing: fx/metal 2% both ways, index/energy 7% long 2% short, crypto 20% long 10% short', () => {
    for (const [sym, [cls]] of Object.entries(SEEDS)) {
        assert.equal(COSTS[sym].financing.long, FINANCING[cls].long, `${sym} long rate`);
        assert.equal(COSTS[sym].financing.short, FINANCING[cls].short, `${sym} short rate`);
    }
});

test('COSTS stopSlip defaults to half the spread on every instrument', () => {
    for (const sym of Object.keys(SEEDS)) assert.equal(COSTS[sym].stopSlip, 0.5, `${sym} stopSlip`);
});

test('costFor with no options: spread x1 outside the rollover window, x5 inside (probed by a MKT buy)', () => {
    // The cost object's fields are not specified, so the effective spread is read from the fill.
    const { simulate } = require('../lib/sim');
    const buy = { i: 0, dir: 1, kind: 'MKT', risk: 0.001 };
    const ex = exitSpec({ timeBars: 1 });
    // Wednesday 14:00Z = 09:00 EST: outside the window. Entry = 1.1 + 0.00002.
    const day = seqBars(utc(2024, 1, 10, 14, 0), [
        [1.1, 1.1005, 1.0995, 1.1],
        [1.1, 1.1005, 1.0995, 1.1],
        [1.1, 1.1005, 1.0995, 1.1],
    ]);
    near(simulate(day, buy, ex, costFor('EURUSD')).entry, 1.10002, 1e-12, 'entry at 09:00 NY');
    // Fill bar 21:55Z = 16:55 EST: inside the window. Entry = 1.1 + 5 * 0.00002 = 1.1001.
    const roll = seqBars(utc(2024, 1, 9, 21, 50), [
        [1.1, 1.1005, 1.0995, 1.1],
        [1.1, 1.1005, 1.0995, 1.1],
        [1.1, 1.1005, 1.0995, 1.1],
    ]);
    near(simulate(roll, buy, ex, costFor('EURUSD')).entry, 1.1001, 1e-12, 'entry at 16:55 NY');
});
