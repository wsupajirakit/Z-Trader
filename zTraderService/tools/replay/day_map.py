"""Addendum P of tools/research/plan.md: can the hours intraday trades in be extended, instrument by instrument?

  python3 -I tools/replay/day_map.py <dir-p> [--k <dir-k>] [--test A09:EURUSD,...]

<dir-p> holds one full replay per block and group, written by
  ta_replay.js --modes intraday --max-open 4 --tune intradayRangeClock=ny,intradayRangeEndMin=<anchor>,
               intradayRangeHours=6 --intraday-window <from>-<to> --out <dir-p>/<group>-<block>.jsonl
with <group> = traded (EURUSD, GBPUSD, USDJPY, XAUUSD) or untuned (the seven cloned pairs) and
<block> = A00 ... A21: the rule breaking the range of the six hours before the anchor, entering in the
three hours after it (New York time).

P1 (a description): with --k, the fills of the K3 replay (window 02:30-16:50, the Asian range) by
instrument and New York time of the signal.
P2 (the test): 32 cells block x instrument and 8 pooled blocks. Training 2018-2022, validation 2023-2024.
A cell passes when: training mean R > 0 with one-sided p < 0.05; validation mean R > 0 with
Benjamini-Hochberg q = 0.10 over all 40 validation p-values (a cell that failed training enters with
p = 1) and mean R > 0 again with the spread doubled; and, for an FX cell, the same block on the pairs
cloned from its family has mean R > 0 in both periods. 2025-2026 is read only for cells named with
--test, which the plan allows once, for cells that passed.
"""
import json, math, os, sys
from datetime import datetime, timezone
from zoneinfo import ZoneInfo

SRC = sys.argv[1]
K_DIR = sys.argv[sys.argv.index('--k') + 1] if '--k' in sys.argv else None
TEST = set(sys.argv[sys.argv.index('--test') + 1].split(',')) if '--test' in sys.argv else set()
NY = ZoneInfo('America/New_York')
T_VAL, T_TEST = 1672531200000, 1735689600000
FILLED = ('tp', 'sl', 'be', 'trail', 'time')
WEEKS = {'train': 5 * 52.18, 'validation': 2 * 52.18, '2025-26': 1.9 * 52.18}
BLOCKS = [('A00', '18:00-00:00', '00:10-03:00'), ('A03', '21:00-03:00', '03:10-06:00'),
          ('A06', '00:00-06:00', '06:10-09:00'), ('A09', '03:00-09:00', '09:10-12:00'),
          ('A12', '06:00-12:00', '12:10-15:00'), ('A15', '09:00-15:00', '15:10-16:50'),
          ('A18', '12:00-18:00', '18:10-21:00'), ('A21', '15:00-21:00', '21:10-24:00')]
TRADED = ('EURUSD', 'GBPUSD', 'USDJPY', 'XAUUSD')
FAMILY = {'EURUSD': ('AUDUSD', 'NZDUSD', 'USDCAD', 'USDCHF', 'EURGBP'),
          'GBPUSD': ('AUDUSD', 'NZDUSD', 'USDCAD', 'USDCHF', 'EURGBP'),
          'USDJPY': ('EURJPY', 'GBPJPY'), 'XAUUSD': ()}
# the replay's spread per instrument (ta_replay.js SPREAD): the stress charges it once more per fill
SPREAD = {'EURUSD': 0.00002, 'GBPUSD': 0.00003, 'USDJPY': 0.003, 'XAUUSD': 0.15}
UNMEASURED_GOLD = ('A18', 'A21', 'A00')


def load(path):
    out = []
    for line in open(path):
        t = json.loads(line)
        if t.get('outcome') not in FILLED:
            continue
        ny = datetime.fromtimestamp(t['signalTs'] / 1000, timezone.utc).astimezone(NY)
        t['ny_min'] = ny.hour * 60 + ny.minute
        t['day'] = t['fillTs'] // 86_400_000
        t['split'] = 'train' if t['fillTs'] < T_VAL else 'validation' if t['fillTs'] < T_TEST else '2025-26'
        out.append(t)
    return out


def cl(x, key='r'):
    """count, mean R, the day-clustered t and its one-sided p (normal) of a list of fills"""
    n = len(x)
    if n < 2:
        return dict(n=n, sum=0.0, mean=float('nan'), t=float('nan'), p=1.0, win=float('nan'))
    s = sum(t[key] for t in x)
    by = {}
    for t in x:
        by[t['day']] = by.get(t['day'], 0.0) + t[key]
    tt = s / math.sqrt(sum(v * v for v in by.values()))
    return dict(n=n, sum=s, mean=s / n, t=tt, p=0.5 * math.erfc(tt / math.sqrt(2)),
                win=100 * sum(1 for t in x if t[key] > 0) / n)


def f(c, weeks=None):
    if c['n'] < 2:
        return f"n {c['n']:4d}" + ' ' * 44
    wk = f" {c['n'] / weeks:4.1f}/wk" if weeks else ''
    return f"n {c['n']:4d}{wk}  mean {c['mean']:+.3f}R  t {c['t']:+5.2f}  win {c['win']:3.0f}%"


def part(x, split, symbols=None):
    return [t for t in x if t['split'] == split and (symbols is None or t['symbol'] in symbols)]


# ---------------- P1: the rule as it is, at later hours, by instrument ----------------
if K_DIR:
    print('P1 (a description, not a test): the Asian-range rule in the window 02:30-16:50 New York (K3 of 3 Dec),')
    print('    by instrument and New York time of the signal\n')
    k3 = load(os.path.join(K_DIR, 'traded-150-1010.jsonl'))
    cuts = [('02:30-07:00 (the window)', 150, 420), ('07:00-08:00', 420, 480), ('09:00-11:00', 540, 660), ('11:00-16:50', 660, 1010)]
    for sym in TRADED:
        print(f'  {sym}')
        for name, lo, hi in cuts:
            x = [t for t in k3 if t['symbol'] == sym and lo <= t['ny_min'] < hi]
            print(f"    {name:24} training {f(cl(part(x, 'train')))}   validation {f(cl(part(x, 'validation')))}")
    print()

# ---------------- P2: the day map ----------------
runs = {}
for b, _, _ in BLOCKS:
    for g in ('traded', 'untuned'):
        path = os.path.join(SRC, f'{g}-{b}.jsonl')
        if os.path.exists(path):
            runs[(g, b)] = load(path)
missing = [b for b, _, _ in BLOCKS if ('traded', b) not in runs or ('untuned', b) not in runs]
if missing:
    print('not replayed yet:', ', '.join(missing))

for t in (t for (g, _), x in runs.items() if g == 'traded' for t in x):
    t['r2'] = t['r'] - SPREAD[t['symbol']] / t['risk']  # the spread charged once more

cells = []  # (block, instrument or ALL, stats...)
for b, rng, ent in BLOCKS:
    if ('traded', b) not in runs:
        continue
    x, u = runs[('traded', b)], runs.get(('untuned', b), [])
    for sym in TRADED + ('ALL',):
        syms = None if sym == 'ALL' else (sym,)
        tr, va = cl(part(x, 'train', syms)), cl(part(x, 'validation', syms))
        va2 = cl(part(x, 'validation', syms), 'r2')
        fam = None if sym == 'ALL' else FAMILY[sym]
        utr = cl(part(u, 'train', fam)) if fam != () else None
        uva = cl(part(u, 'validation', fam)) if fam != () else None
        cells.append(dict(block=b, sym=sym, tr=tr, va=va, va2=va2, utr=utr, uva=uva,
                          te=cl(part(x, '2025-26', syms))))

# Benjamini-Hochberg over the validation p-values of all cells; a cell that failed training enters with p = 1
Q = 0.10
for c in cells:
    c['train_ok'] = c['tr']['n'] >= 2 and c['tr']['mean'] > 0 and c['tr']['p'] < 0.05
    c['p_bh'] = c['va']['p'] if c['train_ok'] and c['va']['n'] >= 2 and c['va']['mean'] > 0 else 1.0
order = sorted(cells, key=lambda c: c['p_bh'])
m = len(order)
k_max = max([i + 1 for i, c in enumerate(order) if c['p_bh'] <= Q * (i + 1) / m], default=0)
for i, c in enumerate(order):
    c['bh_ok'] = i < k_max
for c in cells:
    c['stress_ok'] = c['va2']['n'] >= 2 and c['va2']['mean'] > 0
    c['untuned_ok'] = True if c['utr'] is None else (c['utr']['n'] >= 2 and c['utr']['mean'] > 0 and c['uva']['n'] >= 2 and c['uva']['mean'] > 0)
    c['pass'] = c['train_ok'] and c['bh_ok'] and c['stress_ok'] and c['untuned_ok']

print(f'P2: the day map. {len(cells)} cells; one-sided p from the day-clustered t; Benjamini-Hochberg q = {Q} on validation.')
print('    Each block: the rule on the range of the six hours before its anchor, entries in the three hours after (New York time).\n')
for b, rng, ent in BLOCKS:
    blk = [c for c in cells if c['block'] == b]
    if not blk:
        continue
    print(f'{b}  range {rng}, entries {ent} New York')
    for c in blk:
        why = []
        if not c['train_ok']:
            why.append('training')
        elif not c['bh_ok']:
            why.append('validation')
        if c['train_ok'] and c['bh_ok'] and not c['stress_ok']:
            why.append('spread x2')
        if c['train_ok'] and c['bh_ok'] and not c['untuned_ok']:
            why.append('untuned pairs')
        verdict = 'PASS' if c['pass'] else 'no (' + ', '.join(why) + ')'
        note = '  [gold: spread never measured at these hours]' if c['sym'] == 'XAUUSD' and b in UNMEASURED_GOLD else ''
        print(f"  {c['sym']:7} training {f(c['tr'], WEEKS['train'])} p {c['tr']['p']:.3f} | validation {f(c['va'], WEEKS['validation'])} p {c['va']['p']:.3f} | {verdict}{note}")
        if c['utr'] is not None and c['sym'] != 'ALL':
            print(f"          untuned family: training {f(c['utr'])} | validation {f(c['uva'])}")
    u = runs.get(('untuned', b), [])
    print(f"  untuned, all seven: training {f(cl(part(u, 'train')))} | validation {f(cl(part(u, 'validation')))}")
    print()

control = os.path.join(SRC, 'control-k0.jsonl')
if os.path.exists(control):
    k0 = load(control)
    print('The rule as it trades now (Asian range, entries 02:30-07:00 New York), same replay, for comparison with A03:')
    for sym in TRADED + ('ALL',):
        syms = None if sym == 'ALL' else (sym,)
        print(f"  {sym:7} training {f(cl(part(k0, 'train', syms)), WEEKS['train'])} | validation {f(cl(part(k0, 'validation', syms)), WEEKS['validation'])}")
    print()

passed = [c for c in cells if c['pass']]
print('Passed:', ', '.join(f"{c['block']}:{c['sym']}" for c in passed) or 'none')

# what the data could have shown: the smallest mean that reaches p < 0.05 with these counts
sds = [math.sqrt(sum((t['r'] - c2['mean']) ** 2 for t in xs) / (len(xs) - 1))
       for (g, b), x in runs.items() if g == 'traded'
       for xs in [part(x, 'train')] if len(xs) > 30 for c2 in [cl(xs)]]
if sds:
    sd = sum(sds) / len(sds)
    ns = sorted(c['tr']['n'] for c in cells if c['sym'] != 'ALL' and c['tr']['n'] >= 2)
    npool = sorted(c['tr']['n'] for c in cells if c['sym'] == 'ALL' and c['tr']['n'] >= 2)
    if ns and npool:
        mid, midp = ns[len(ns) // 2], npool[len(npool) // 2]
        print(f"\nSD of a trade in training: {sd:.2f}R. A cell of one instrument has a median of {mid} training fills: "
              f"p < 0.05 needs a mean above {1.645 * sd / math.sqrt(mid):+.3f}R; a pooled block ({midp} fills) above {1.645 * sd / math.sqrt(midp):+.3f}R.")

# per instrument: the block outside the current hours that lost least (training + validation together)
print('\nPer instrument, the blocks by mean R over training and validation together (a description):')
for sym in TRADED:
    rows = []
    for b, rng, ent in BLOCKS:
        if ('traded', b) not in runs:
            continue
        x = [t for t in runs[('traded', b)] if t['symbol'] == sym and t['split'] != '2025-26']
        rows.append((b, ent, cl(x)))
    rows.sort(key=lambda r: -(r[2]['mean'] if r[2]['n'] >= 2 else -9))
    print(f'  {sym}: ' + ' · '.join(f"{b} {c['mean']:+.3f}R (n {c['n']}, t {c['t']:+.1f})" for b, ent, c in rows if c['n'] >= 2))

print('\nPer block, the four instruments together, training and validation in one (2018-2024; a description):')
for b, rng, ent in BLOCKS:
    if ('traded', b) not in runs:
        continue
    x = [t for t in runs[('traded', b)] if t['split'] != '2025-26']
    u = [t for t in runs.get(('untuned', b), []) if t['split'] != '2025-26']
    c, cu = cl(x), cl(u)
    print(f"  {b} entries {ent}: {c['n'] / (WEEKS['train'] + WEEKS['validation']):4.1f} fills/wk  mean {c['mean']:+.3f}R  t {c['t']:+5.2f}  win {c['win']:.0f}%"
          f"  | untuned seven: mean {cu['mean']:+.3f}R  t {cu['t']:+5.2f}")
if os.path.exists(control):
    c = cl([t for t in k0 if t['split'] != '2025-26'])
    print(f"  the rule as it trades (London open): {c['n'] / (WEEKS['train'] + WEEKS['validation']):4.1f} fills/wk  mean {c['mean']:+.3f}R  t {c['t']:+5.2f}  win {c['win']:.0f}%")

if TEST:
    print('\n2025-2026 (spent period: read once, for cells that passed; no longer blind)')
    for c in cells:
        if f"{c['block']}:{c['sym']}" in TEST:
            print(f"  {c['block']} {c['sym']:7} {f(c['te'], WEEKS['2025-26'])}")
