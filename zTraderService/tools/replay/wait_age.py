"""Addendum J of tools/research/plan.md: how old a swing setup is when its order fills, and what those fills did.

  python3 -I tools/replay/wait_age.py <dir with traded-nocap.jsonl and untuned-nocap.jsonl> [label=group=file ...]

Setup age = fill time - first round of the unbroken run that proposed that side at that level.
"""
import json, math, os, sys

SRC = sys.argv[1]
T_VAL, T_TEST = 1672531200000, 1735689600000
FILLED = ('tp', 'sl', 'be', 'trail', 'time')
H = 3_600_000
BUCKETS = [(0, 1, 'under 1 h'), (1, 3, '1-3 h'), (3, 6, '3-6 h'), (6, 12, '6-12 h'), (12, 24, '12-24 h'), (24, 1e9, 'over 24 h')]


def load(name):
    out = []
    for line in open(os.path.join(SRC, name)):
        t = json.loads(line)
        if t.get('outcome') not in FILLED:
            continue
        t['age_h'] = max(0.0, (t['fillTs'] - t.get('setupTs', t['signalTs'])) / H)
        t['day'] = t['fillTs'] // 86_400_000
        t['split'] = 'train' if t['fillTs'] < T_VAL else 'validation' if t['fillTs'] < T_TEST else '2025-26'
        out.append(t)
    return out


def cl(x):
    n = len(x)
    if n < 2:
        return dict(n=n, sum=sum(t['r'] for t in x), mean=float('nan'), t=float('nan'), var=float('nan'))
    by, s = {}, 0.0
    for t in x:
        s += t['r']
        d = by.setdefault(t['day'], [0.0, 0])
        d[0] += t['r']
        d[1] += 1
    m = s / n
    return dict(n=n, sum=s, mean=m, t=s / math.sqrt(sum(v[0] ** 2 for v in by.values())),
                var=sum((v[0] - v[1] * m) ** 2 for v in by.values()) / n ** 2)


f = lambda c: f"n {c['n']:4d} mean {c['mean']:+.3f}R t {c['t']:+.1f}" if c['n'] > 1 else f"n {c['n']:4d}"

if len(sys.argv) == 2:
    for group in ('traded', 'untuned'):
        fills = load(f'{group}-nocap.jsonl')
        print(f"\n{group}: {len(fills)} fills")
        for sp in ('train', 'validation', '2025-26'):
            x = [t for t in fills if t['split'] == sp]
            ages = sorted(t['age_h'] for t in x)
            q = lambda p: ages[min(len(ages) - 1, int(p * len(ages)))]
            print(f"  {sp}: median age {q(0.5):.1f} h, 75% by {q(0.75):.1f} h, 90% by {q(0.9):.1f} h, 95% by {q(0.95):.1f} h")
            for lo, hi, name in BUCKETS:
                b = [t for t in x if lo <= t['age_h'] < hi]
                print(f"      {name:10} {100*len(b)/len(x):4.0f}% {f(cl(b))}")
            young = [t for t in x if t['age_h'] < 6]
            old = [t for t in x if t['age_h'] >= 6]
            A, B = cl(young), cl(old)
            if A['n'] > 1 and B['n'] > 1:
                d = B['mean'] - A['mean']
                print(f"      6 h and older minus younger: {d:+.3f}R t {d / math.sqrt(A['var'] + B['var']):+.1f}")
        tr = sorted(t['age_h'] for t in fills if t['split'] == 'train')
        if group == 'traded':
            for cap in (1, 3, 6, 12, 24):
                share = sum(1 for a in tr if a < cap) / len(tr)
                print(f"  training fills that had happened by {cap:2d} h: {100*share:.0f}%")
            pick = next(c for c in (1, 3, 6, 12, 24) if sum(1 for a in tr if a < c) / len(tr) >= 0.9)
            print(f"  J2: the smallest cap with at least 90% of the training fills = {pick} h")
else:
    # compare capped runs with the uncapped one: files given as label=path
    base = {g: load(f'{g}-nocap.jsonl') for g in ('traded', 'untuned')}
    for spec in sys.argv[2:]:
        label, group, path = spec.split('=')
        capped = load(path)
        print(f"\n{label} / {group}")
        for sp in ('train', 'validation', '2025-26'):
            x = cl([t for t in base[group] if t['split'] == sp])
            y = cl([t for t in capped if t['split'] == sp])
            d = y['mean'] - x['mean']
            tt = d / math.sqrt(x['var'] + y['var'])
            print(f"  {sp:10} no cap n {x['n']:4d} sum {x['sum']:+7.1f}R mean {x['mean']:+.3f} | cap n {y['n']:4d} sum {y['sum']:+7.1f}R mean {y['mean']:+.3f} (t {y['t']:+.1f})"
                  f" | mean diff {d:+.3f} t {tt:+.1f} | sum diff {y['sum'] - x['sum']:+.1f}R")
