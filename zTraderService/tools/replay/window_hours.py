"""Addendum K of tools/research/plan.md: is the intraday window (new entries 02:30-07:00 New York) the right one?

  python3 -I tools/replay/window_hours.py <dir> [--test]

<dir> holds one full replay per window and group, written by
  ta_replay.js --modes intraday --max-open 4 --intraday-window <from>-<to> --out <dir>/<group>-<from>-<to>.jsonl
with <group> = traded (EURUSD, GBPUSD, USDJPY, XAUUSD) or untuned (the seven cloned pairs).

For each window: the whole replay (fills, total R, mean R, day-clustered t) and the trades that decide,
i.e. the fills it adds outside 02:30-07:00 New York (for the narrower window: the fills of the current
window that it removes). Training 2018-2022 and validation 2023-2024; 2025-2026 only with --test, which
the plan allows once, for a window that has passed, labelled as no longer blind.
"""
import json, math, os, sys
from datetime import datetime, timezone
from zoneinfo import ZoneInfo

SRC = sys.argv[1]
TEST = '--test' in sys.argv
NY = ZoneInfo('America/New_York')
T_VAL, T_TEST = 1672531200000, 1735689600000
FILLED = ('tp', 'sl', 'be', 'trail', 'time')
BASE = (150, 420)
WINDOWS = [('K0', 150, 420), ('K1', 150, 480), ('K2', 150, 660), ('K3', 150, 1010), ('K4', 540, 660), ('K5', 150, 300)]
SPLITS = ('train', 'validation') + (('2025-26',) if TEST else ())
hhmm = lambda m: f'{m // 60:02d}:{m % 60:02d}'


def load(group, lo, hi):
    out = []
    for line in open(os.path.join(SRC, f'{group}-{lo}-{hi}.jsonl')):
        t = json.loads(line)
        if t.get('outcome') not in FILLED:
            continue
        ny = datetime.fromtimestamp(t['signalTs'] / 1000, timezone.utc).astimezone(NY)
        t['ny_min'] = ny.hour * 60 + ny.minute
        t['day'] = t['fillTs'] // 86_400_000
        t['split'] = 'train' if t['fillTs'] < T_VAL else 'validation' if t['fillTs'] < T_TEST else '2025-26'
        out.append(t)
    return out


def cl(x):
    """count, total R, mean R and the day-clustered t of a list of fills"""
    n = len(x)
    s = sum(t['r'] for t in x)
    if n < 2:
        return dict(n=n, sum=s, mean=float('nan'), t=float('nan'), win=float('nan'))
    by = {}
    for t in x:
        by[t['day']] = by.get(t['day'], 0.0) + t['r']
    return dict(n=n, sum=s, mean=s / n, t=s / math.sqrt(sum(v * v for v in by.values())),
                win=100 * sum(1 for t in x if t['r'] > 0) / n)


def f(c):
    if c['n'] < 2:
        return f"n {c['n']:5d}"
    return f"n {c['n']:5d}  total {c['sum']:+8.1f}R  mean {c['mean']:+.3f}R  t {c['t']:+5.1f}  win {c['win']:3.0f}%"


inside = lambda t: BASE[0] <= t['ny_min'] < BASE[1]
runs = {(g, k): load(g, lo, hi) for g in ('traded', 'untuned') for k, lo, hi in WINDOWS}

print('The whole replay of each window')
for k, lo, hi in WINDOWS:
    print(f'\n{k}  {hhmm(lo)}-{hhmm(hi)} New York')
    for g in ('traded', 'untuned'):
        for sp in SPLITS:
            x = [t for t in runs[(g, k)] if t['split'] == sp]
            base = [t for t in runs[(g, 'K0')] if t['split'] == sp]
            d = sum(t['r'] for t in x) - sum(t['r'] for t in base)
            print(f"  {g:8} {sp:10} {f(cl(x))}   against K0 {d:+7.1f}R")

print('\n\nThe trades that decide')
verdict = {}
for k, lo, hi in WINDOWS[1:]:
    removes = k == 'K5'
    print(f"\n{k}  {hhmm(lo)}-{hhmm(hi)}: " + ('fills of K0 signalled 05:00-07:00, which it removes' if removes else 'fills it adds outside 02:30-07:00'))
    cells = {}
    for g in ('traded', 'untuned'):
        for sp in SPLITS:
            if removes:
                x = [t for t in runs[(g, 'K0')] if t['split'] == sp and t['ny_min'] >= hi]
            else:
                x = [t for t in runs[(g, k)] if t['split'] == sp and not inside(t)]
            cells[(g, sp)] = c = cl(x)
            print(f"  {g:8} {sp:10} {f(c)}")
    sign = -1 if removes else 1
    tr, va = cells[('traded', 'train')], cells[('traded', 'validation')]
    ok = lambda c, need: c['n'] > 1 and sign * c['mean'] > 0 and sign * c['t'] >= need
    steps = [
        ('training t', ok(tr, 2.33)),
        ('validation t', ok(va, 1.65)),
        ('untuned sign', all(cells[('untuned', sp)]['n'] > 1 and sign * cells[('untuned', sp)]['mean'] > 0 for sp in ('train', 'validation'))),
    ]
    if not removes:
        more = all(sum(t['r'] for t in runs[('traded', k)] if t['split'] == sp) > sum(t['r'] for t in runs[('traded', 'K0')] if t['split'] == sp)
                   for sp in ('train', 'validation'))
        steps.append(('total above K0', more))
    verdict[k] = all(v for _, v in steps)
    print('  ' + ' · '.join(f"{name}: {'yes' if v else 'no'}" for name, v in steps) + f"  ->  {'PASSES' if verdict[k] else 'does not pass'}")

print('\n\nK3, fills by New York hour of the signal (a description, not a test)')
for g in ('traded', 'untuned'):
    print(f'\n  {g}')
    for h in range(2, 17):
        row = []
        for sp in SPLITS:
            x = [t for t in runs[(g, 'K3')] if t['split'] == sp and t['ny_min'] // 60 == h]
            c = cl(x)
            row.append(f"{sp} n {c['n']:4d} mean {c['mean']:+.3f}R t {c['t']:+4.1f}" if c['n'] > 1 else f"{sp} n {c['n']:4d}" + ' ' * 22)
        print(f"    {h:02d}:00  " + '   '.join(row))

passed = [k for k, v in verdict.items() if v]
print('\n\nPassed: ' + (', '.join(passed) if passed else 'none — the window stays 02:30-07:00 New York'))
