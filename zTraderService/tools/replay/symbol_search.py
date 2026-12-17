#!/usr/bin/env python3
"""Addendum V of tools/research/plan.md: the bot's rules on each instrument it does not trade.

Reads one trade file per cell (<SYMBOL>-<rule>.jsonl, written by ta_replay.js --out, one instrument
and one rule a file) and judges each cell on the R of its filled trades:

    training 2018-2022, validation 2023-2024 (by the year of the fill)
    candidate = mean > 0 with t >= 2.33 in training AND mean > 0 with t >= 1.65 in validation

    python3 -I tools/replay/symbol_search.py <dir> [--ref <dir-with-ref-intraday/ref-swing.jsonl>]
            [--spread2 <dir>]  the same cells at twice the spread (V2a): mean > 0 in both periods
            [--test <dir>]     the same cells on 2025-2026 (V2b): mean > 0
            [--json out.json]

Nothing here chooses a parameter: the rules, the periods and the thresholds are the registered ones.
"""
import json
import math
import os
import sys
from collections import defaultdict
from datetime import datetime, timezone

FILLED = {'tp', 'sl', 'be', 'trail', 'time', 'review', 'rstop'}
RULES = ['london', 'new-york', 'asia', 'swing']
CLASSES = {
    'pairs': ['AUDUSD', 'NZDUSD', 'USDCAD', 'USDCHF', 'EURGBP', 'EURJPY', 'GBPJPY', 'AUDJPY', 'CADJPY', 'AUDNZD',
              'EURAUD', 'EURCHF', 'GBPAUD'],
    'metals': ['XAGUSD'],
    'energy': ['XTIUSD', 'XBRUSD'],
    'indices': ['US500', 'USTEC', 'US30', 'US2000', 'DE40', 'UK100', 'JP225', 'AUS200', 'HK50'],
    'crypto': ['BTCUSD', 'ETHUSD'],
}
SYMBOLS = [s for group in CLASSES.values() for s in group]
T_TRAIN, T_VALID = 2.33, 1.65
# the assumed financing of tools/research/lib/costs.js, a year, of the price (long, short)
FINANCING = {'pairs': (0.02, 0.02), 'metals': (0.02, 0.02), 'energy': (0.07, 0.02), 'indices': (0.07, 0.02),
             'crypto': (0.20, 0.10)}
WEEKS = {'train': 5 * 52.18, 'valid': 2 * 52.18, 'test': 99.6}  # 2025-01-01 .. 2026-11-27


def year(ts):
    return datetime.fromtimestamp(ts / 1000, timezone.utc).year


def period(ts):
    y = year(ts)
    return 'train' if y <= 2022 else 'valid' if y <= 2024 else 'test'


def read(path, symbol=None):
    out = []
    if not os.path.exists(path):
        return None
    with open(path) as f:
        for line in f:
            t = json.loads(line)
            if t.get('outcome') in FILLED and t.get('fillTs') and (symbol is None or t['symbol'] == symbol):
                out.append(t)
    return out


def stat(rs):
    n = len(rs)
    if not n:
        return {'n': 0, 'mean': None, 't': None, 'sum': 0.0, 'win': None}
    mean = sum(rs) / n
    sd = math.sqrt(sum((r - mean) ** 2 for r in rs) / (n - 1)) if n > 1 else 0.0
    t = mean / (sd / math.sqrt(n)) if sd > 0 else 0.0
    return {'n': n, 'mean': mean, 't': t, 'sum': sum(rs), 'win': 100 * sum(1 for r in rs if r > 0) / n}


def cell(trades, financing=None):
    """the figures of one cell per period; with `financing` the assumed cost of the days held is taken off each R"""
    by = defaultdict(list)
    for t in trades:
        r = t['r']
        if financing is not None and t.get('exitTs'):
            days = max(0.0, (t['exitTs'] - t['fillTs']) / 86_400_000)
            rate = financing[0] if t['dir'] > 0 else financing[1]
            r -= t['entry'] * rate * days / 365 / t['risk']
        by[period(t['fillTs'])].append(r)
    return {p: stat(by[p]) for p in ('train', 'valid', 'test')}


def is_candidate(c):
    a, b = c['train'], c['valid']
    return bool(a['n'] and b['n'] and a['mean'] > 0 and a['t'] >= T_TRAIN and b['mean'] > 0 and b['t'] >= T_VALID)


def f(v, d=3, sign=True):
    if v is None:
        return '   -  '
    return f'{v:+.{d}f}' if sign else f'{v:.{d}f}'


def klass(symbol):
    return next(k for k, v in CLASSES.items() if symbol in v)


def main():
    args = sys.argv[1:]
    if not args:
        sys.exit(__doc__)
    base = args[0]
    opt = lambda name: args[args.index(name) + 1] if name in args else None
    cells = {}
    missing = []
    for s in SYMBOLS:
        for r in RULES:
            trades = read(os.path.join(base, f'{s}-{r}.jsonl'))
            if trades is None:
                missing.append(f'{s}-{r}')
                continue
            cells[(s, r)] = {'trades': trades, **cell(trades)}
    print(f'Cells read: {len(cells)} of {len(SYMBOLS) * len(RULES)}' + (f' (missing: {", ".join(missing)})' if missing else ''))
    print(f'Candidate: mean > 0 and t >= {T_TRAIN} in 2018-2022, and mean > 0 and t >= {T_VALID} in 2023-2024\n')

    # the traded instruments, for comparison (not part of the search)
    ref = opt('--ref')
    if ref:
        print('For comparison, the instruments the bot trades (same rules, same years):')
        for name, rule, syms in (('ref-intraday.jsonl', 'london', ['EURUSD', 'GBPUSD', 'USDJPY', 'XAUUSD']),
                                 ('ref-swing.jsonl', 'swing', ['EURUSD', 'GBPUSD', 'USDJPY'])):
            for s in syms:
                trades = read(os.path.join(ref, name), s)
                if trades is None:
                    continue
                c = cell(trades)
                print(f'  {s:7} {rule:8} train n {c["train"]["n"]:4} mean {f(c["train"]["mean"])} t {f(c["train"]["t"], 1)}'
                      f' | valid n {c["valid"]["n"]:4} mean {f(c["valid"]["mean"])} t {f(c["valid"]["t"], 1)}')
        print()

    for r in RULES:
        print(f'== {r}')
        print('  symbol   class    | train: n   mean R     t    sum R  /wk | valid: n   mean R     t    sum R  /wk | verdict')
        for s in SYMBOLS:
            c = cells.get((s, r))
            if not c:
                continue
            a, b = c['train'], c['valid']
            both = a['n'] and b['n'] and a['mean'] > 0 and b['mean'] > 0
            verdict = 'CANDIDATE' if is_candidate(c) else 'positive in both, short of the test' if both else ''
            print(f'  {s:7}  {klass(s):8} | {a["n"]:8} {f(a["mean"])} {f(a["t"], 1):>6} {f(a["sum"], 1):>8} {a["n"] / WEEKS["train"]:4.1f} |'
                  f' {b["n"]:8} {f(b["mean"])} {f(b["t"], 1):>6} {f(b["sum"], 1):>8} {b["n"] / WEEKS["valid"]:4.1f} | {verdict}')
        print()

    print('== the classes taken together (every trade of the class under the rule)')
    for r in RULES:
        for k, syms in CLASSES.items():
            rs = defaultdict(list)
            for s in syms:
                for t in cells.get((s, r), {}).get('trades', []):
                    rs[period(t['fillTs'])].append(t['r'])
            a, b = stat(rs['train']), stat(rs['valid'])
            print(f'  {r:8} {k:8} train n {a["n"]:5} mean {f(a["mean"])} t {f(a["t"], 1):>6} | valid n {b["n"]:5} mean {f(b["mean"])} t {f(b["t"], 1):>6}')
    print()

    candidates = [k for k, c in cells.items() if is_candidate(c)]
    both = [k for k, c in cells.items()
            if not is_candidate(c) and c['train']['n'] and c['valid']['n'] and c['train']['mean'] > 0 and c['valid']['mean'] > 0]
    n_pos_train = sum(1 for c in cells.values() if c['train']['n'] and c['train']['mean'] > 0)
    n_pos_valid = sum(1 for c in cells.values() if c['valid']['n'] and c['valid']['mean'] > 0)
    print(f'Cells with a mean above zero: training {n_pos_train} of {len(cells)}, validation {n_pos_valid} of {len(cells)}')
    print(f'Positive in both periods, short of the test: {len(both)}: ' + ', '.join(f'{s} {r}' for s, r in both))
    print(f'CANDIDATES: {len(candidates)}' + (': ' + ', '.join(f'{s} {r}' for s, r in candidates) if candidates else ''))

    # V2: the checks of a candidate
    spread2, test = opt('--spread2'), opt('--test')
    for s, r in candidates:
        print(f'\n-- {s} {r}')
        ok = True
        if spread2:
            trades = read(os.path.join(spread2, f'{s}-{r}.jsonl'))
            if trades is None:
                print('   (a) twice the spread: not run')
            else:
                c = cell(trades)
                passed = c['train']['mean'] > 0 and c['valid']['mean'] > 0
                ok = ok and passed
                print(f'   (a) twice the spread: train {f(c["train"]["mean"])} (t {f(c["train"]["t"], 1)}), valid {f(c["valid"]["mean"])}'
                      f' (t {f(c["valid"]["t"], 1)}) -> {"holds" if passed else "FAILS"}')
        if test:
            trades = read(os.path.join(test, f'{s}-{r}.jsonl'))
            if trades is None:
                print('   (b) 2025-2026: not run')
            else:
                c = cell(trades)['test']
                passed = bool(c['n'] and c['mean'] > 0)
                ok = ok and passed
                print(f'   (b) 2025-2026 (one run, years no longer blind): n {c["n"]}, mean {f(c["mean"])}, t {f(c["t"], 1)}, sum {f(c["sum"], 1)}R'
                      f' -> {"holds" if passed else "FAILS"}')
        if r == 'swing':
            c = cell(cells[(s, r)]['trades'], FINANCING[klass(s)])
            passed = c['train']['mean'] > 0 and c['valid']['mean'] > 0
            ok = ok and passed
            print(f'   (c) with the assumed financing: train {f(c["train"]["mean"])}, valid {f(c["valid"]["mean"])} -> {"holds" if passed else "FAILS"}')
        if spread2 and test:
            print(f'   => {"A LEAD" if ok else "not a lead"}')

    out = opt('--json')
    if out:
        with open(out, 'w') as fh:
            json.dump({f'{s} {r}': {p: {k: v for k, v in c[p].items()} for p in ('train', 'valid')} | {'candidate': is_candidate(c)}
                       for (s, r), c in cells.items()}, fh, indent=1)


if __name__ == '__main__':
    main()
