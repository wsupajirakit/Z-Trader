'use strict';
// revup — Addendum B: revasia with k = 2, fading UP abnormal days only (Caporale & Plastun table 4).
const U = require('./_util');
const revasia = require('./revasia');
const base = revasia.grid.find((p) => p.k === 2);

module.exports = {
    id: 'revup',
    family: 'mean-reversion',
    title: 'Addendum B: fade an abnormal UP day in the next Asian session',
    grid: [{ ...base, name: 'k2-up' }],
    exits: revasia.exits,
    refExit: 'time',
    symbols: null,
    key: (p) => p.name,
    roleOf: U.roleOf,
    generate: (ctx, p) => revasia.generate(ctx, p).filter((s) => s.dir === -1),
};
