'use strict';
// Applies the pass rule of the pre-registered plan (.local/research/hypotheses.md) to runner output.
//
//   node tools/research/evaluate.js --run <run dir> --x2 <run dir with --spread-mult 2> [--test <run dir>]
//
// Per variant, pooled over its PRIMARY instruments (hold-out instruments are reported apart):
//   1. train: mean R > 0, day-block bootstrap one-sided p < 0.05, mean R > 0 on >= 60% of the
//      primary instruments with 20+ trades;
//   2. validation: mean R > 0, Benjamini-Hochberg q = 0.10 over all variants (a variant that failed
//      step 1 enters with p = 1), and mean R > 0 with the spread doubled;
//   3. test (only with --test): reported as it comes out; recommended only if mean R > 0.

const fs = require('fs');
const path = require('path');
const stats = require('./lib/stats');

const args = {};
for (let k = 2; k < process.argv.length; k++) {
    if (process.argv[k].startsWith('--')) args[process.argv[k].slice(2)] = process.argv[k + 1];
}
const home = process.env.HOME;
const resolve = (p) => (p ? path.resolve(p.replace(/^~(?=\/)/, home)) : null);
const RUN = resolve(args.run);
const X2 = resolve(args.x2);
const TEST = resolve(args.test);
if (!RUN || !X2) {
    console.error('usage: node tools/research/evaluate.js --run <dir> --x2 <dir> [--test <dir>]');
    process.exit(2);
}

// variant -> { primary, holdout } from the strategy modules
const roles = new Map();
for (const f of fs.readdirSync(path.join(__dirname, 'strategies'))) {
    if (f.startsWith('_') || !f.endsWith('.js')) continue;
    const st = require(path.join(__dirname, 'strategies', f));
    if (!st.roleOf) continue;
    for (const p of st.grid) {
        const key = String(st.key(p)).replace(/[^A-Za-z0-9=,._+-]/g, '_');
        for (const ex of st.exits) roles.set(`${st.id}|${key}|${ex.id}`, { primary: p.primary || [], holdout: p.holdout || [] });
    }
}

function readSummary(dir) {
    const rows = new Map(); // variant -> split -> symbol -> row
    for (const line of fs.readFileSync(path.join(dir, 'summary.jsonl'), 'utf8').split('\n')) {
        if (!line) continue;
        const r = JSON.parse(line);
        if (!r.split) continue;
        if (!rows.has(r.variant)) rows.set(r.variant, {});
        const v = rows.get(r.variant);
        (v[r.split] ||= {})[r.symbol] = r;
    }
    return rows;
}

function pool(bySymbol, symbols) {
    const a = { n: 0, wins: 0, sumR: 0, sumR2: 0, sumWin: 0, sumLoss: 0, weeks: 0, per: [] };
    for (const s of symbols) {
        const r = bySymbol && bySymbol[s];
        if (!r) continue;
        a.n += r.n; a.wins += r.wins; a.sumR += r.sumR; a.sumR2 += r.sumR2;
        a.sumWin += r.sumWinR; a.sumLoss += r.sumLossR; a.weeks = Math.max(a.weeks, r.weeks);
        if (r.n >= 20) a.per.push(r.sumR / r.n);
    }
    a.mean = a.n ? a.sumR / a.n : NaN;
    const varR = a.n > 1 ? (a.sumR2 - a.n * a.mean * a.mean) / (a.n - 1) : NaN;
    a.t = a.n > 1 && varR > 0 ? a.mean / Math.sqrt(varR / a.n) : NaN;
    a.win = a.n ? a.wins / a.n : NaN;
    a.wilson = stats.wilson(a.wins, a.n);
    a.pf = a.sumLoss < 0 ? a.sumWin / -a.sumLoss : NaN;
    a.perWeek = a.weeks ? a.n / a.weeks : 0;
    a.sharePos = a.per.length ? a.per.filter((m) => m > 0).length / a.per.length : NaN;
    return a;
}

function bootstrap(dir, variant, split) {
    const f = path.join(dir, 'daily', `${variant}.json`);
    if (!fs.existsSync(f)) return { p: 1 };
    const series = JSON.parse(fs.readFileSync(f, 'utf8'))[split];
    if (!series || !series.length) return { p: 1 };
    return stats.dayBlockBootstrap(series, { B: 4000, seed: 7 });
}

const main = readSummary(RUN);
const x2 = readSummary(X2);
const test = TEST ? readSummary(TEST) : null;
const rows = [];
for (const [variant, role] of roles) {
    if (!main.has(variant)) continue;
    const v = main.get(variant);
    const tr = pool(v.train, role.primary);
    const va = pool(v.validation, role.primary);
    const vaX2 = pool(x2.get(variant)?.validation, role.primary);
    const hoTr = pool(v.train, role.holdout);
    const hoVa = pool(v.validation, role.holdout);
    const bTr = bootstrap(RUN, variant, 'train');
    const trainPass = tr.mean > 0 && bTr.p < 0.05 && tr.sharePos >= 0.6;
    const bVa = trainPass ? bootstrap(RUN, variant, 'validation') : { p: 1 };
    const row = { variant, tr, va, vaX2, hoTr, hoVa, pTrain: bTr.p, pVal: bVa.p, trainPass };
    if (test) {
        const tv = test.get(variant);
        row.te = pool(tv?.test, role.primary);
        row.hoTe = pool(tv?.test, role.holdout);
        row.pTest = bootstrap(TEST, variant, 'test').p;
    }
    rows.push(row);
}
const sig = stats.bhFdr(rows.map((r) => r.pVal), 0.1);
rows.forEach((r, k) => {
    r.fdr = sig[k];
    r.pass = r.trainPass && r.va.mean > 0 && r.fdr && r.vaX2.mean > 0;
});

const f = (x, d = 3) => (Number.isFinite(x) ? (x >= 0 ? '+' : '') + x.toFixed(d) : '   -  ');
const pct = (x) => (Number.isFinite(x) ? `${(100 * x).toFixed(0)}%` : ' - ');
console.log('variant'.padEnd(34), '| TRAIN n  /wk  win  [wilson]   meanR    t     p    inst+ | VALID n  win   meanR    t     p    x2   | hold-out tr / va | verdict');
for (const r of rows.sort((a, b) => b.tr.mean - a.tr.mean)) {
    const w = (a) => `${pct(a.win)} [${pct(a.wilson[0])}-${pct(a.wilson[1])}]`;
    let verdict = r.pass ? 'PASS' : r.trainPass ? 'train only' : '-';
    if (test && r.pass) verdict += ` | TEST n ${r.te.n} win ${pct(r.te.win)} meanR ${f(r.te.mean)} t ${f(r.te.t, 1)} p ${r.pTest.toFixed(3)} hold-out ${f(r.hoTe.mean)}`;
    console.log(
        r.variant.padEnd(34), '|',
        String(r.tr.n).padStart(6), r.tr.perWeek.toFixed(1).padStart(5), w(r.tr).padEnd(16), f(r.tr.mean), f(r.tr.t, 1).padStart(6), r.pTrain.toFixed(3), pct(r.tr.sharePos).padStart(5), '|',
        String(r.va.n).padStart(6), pct(r.va.win).padStart(4), f(r.va.mean), f(r.va.t, 1).padStart(6), (r.trainPass ? r.pVal.toFixed(3) : '  -  '), f(r.vaX2.mean), '|',
        f(r.hoTr.mean), '/', f(r.hoVa.mean), '|', verdict,
    );
}
const out = path.join(RUN, 'evaluation.json');
fs.writeFileSync(out, JSON.stringify(rows.map((r) => ({ variant: r.variant, trainPass: r.trainPass, pass: r.pass, pTrain: r.pTrain, pVal: r.pVal,
    train: { n: r.tr.n, mean: r.tr.mean, t: r.tr.t, win: r.tr.win, perWeek: r.tr.perWeek, sharePos: r.tr.sharePos },
    validation: { n: r.va.n, mean: r.va.mean, t: r.va.t, win: r.va.win, x2mean: r.vaX2.mean },
    holdout: { train: r.hoTr.mean, validation: r.hoVa.mean }, test: r.te ? { n: r.te.n, mean: r.te.mean, t: r.te.t, win: r.te.win, p: r.pTest, holdout: r.hoTe.mean } : null })), null, 1));
console.log(`\n${rows.length} variants · passed train ${rows.filter((r) => r.trainPass).length} · passed validation ${rows.filter((r) => r.pass).length} · written ${out.replace(home, '~')}`);
