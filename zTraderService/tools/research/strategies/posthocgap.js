'use strict';
// posthocgap — Addendum A of the plan: wkgap with the exit at 16:50 NY instead of 16:55 NY.
const U = require('./_util');
const wkgap = require('./wkgap');

module.exports = {
    id: 'posthocgap',
    family: 'post-hoc',
    title: 'Addendum A: weekend-gap fade, exit 16:50 NY',
    grid: wkgap.grid.map((p) => ({ ...p })),
    exits: wkgap.exits,
    refExit: 'time',
    symbols: null,
    key: (p) => `${wkgap.key(p)}-1650`,
    roleOf: U.roleOf,
    generate: (ctx, p) => wkgap.generate(ctx, p).map((s) => ({ ...s, exitAtTs: s.exitAtTs - 5 * 60_000 })),
};
