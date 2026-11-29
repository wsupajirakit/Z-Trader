'use strict';
// posthoc — Addendum A of the plan: clockx post-london with a 16:50 NY exit (16:55 fell inside the
// rollover window of the cost model). Everything else as in clockx.
const U = require('./_util');
const clockx = require('./clockx');

module.exports = {
    id: 'posthoc',
    family: 'post-hoc',
    title: 'Addendum A: short USD 16:00 London -> 16:50 NY',
    grid: [{ ...clockx.grid.find((p) => p.name === 'post-london'), name: 'post-london-1650', exitMin: 16 * 60 + 50 }],
    exits: clockx.exits,
    refExit: 'time',
    symbols: null,
    key: (p) => p.name,
    roleOf: U.roleOf,
    generate: (ctx, p) => clockx.generate(ctx, p),
};
