"""Addendum R of tools/research/plan.md: what the stop does after the fill, and a waiting order
whose target the market reaches first.

  python3 -I tools/replay/review_rules.py <dir-r>

<dir-r> holds full replays written by ta_replay.js:
  traded-<variant>.jsonl     --modes intraday --sessions london --max-open 4 --manage <variant>
                             (current, ratchet50, ratchet50-early, near-target, stall-6h, day-flat)
  swing-live.jsonl           --modes swing --max-open 4 --cancel-stale swing,position --max-wait swing=720
  swing-target-first.jsonl   the same with --cancel-target-first swing

R1: every variant against "current" by the R of each UTC fill day (variant minus current, over the
days either has a fill). R2: the same for target-first against the live swing rule. Then two
descriptions: what became of the fills that showed +1R, and the swing fills by the session they
came in. Training 2018-2022, validation 2023-2024; 2025-2026 is not read.
"""
import json, math, os, sys
from datetime import datetime, timezone
from zoneinfo import ZoneInfo

SRC = sys.argv[1]
T_VAL, T_TEST = 1672531200000, 1735689600000
FILLED = ('tp', 'sl', 'be', 'trail', 'time')
SPLITS = ('train', 'validation')
WEEKS = {'train': 5 * 52.18, 'validation': 2 * 52.18}
VARIANTS = ['current', 'ratchet50', 'ratchet50-early', 'near-target', 'stall-6h', 'day-flat']
NY = ZoneInfo('America/New_York')


def load(name):
    path = os.path.join(SRC, name)
    if not os.path.exists(path):
        return None
    out = []
    for line in open(path):
        t = json.loads(line)
        if t.get('outcome') not in FILLED or t['fillTs'] >= T_TEST:
            continue
        # the replay stops tracking the open result on the bar that closes the trade: a trade that
        # closed at its target was at the target
        if t['outcome'] == 'tp':
            t['mfe'] = max(t.get('mfe', 0), abs(t['tp'] - t['entry']) / t['risk'])
        t['day'] = t['fillTs'] // 86_400_000
        t['split'] = 'train' if t['fillTs'] < T_VAL else 'validation'
        out.append(t)
    return out


def cl(x):
    n = len(x)
    if n < 2:
        return None
    s = sum(t['r'] for t in x)
    by = {}
    for t in x:
        by[t['day']] = by.get(t['day'], 0.0) + t['r']
    return dict(n=n, sum=s, mean=s / n, t=s / math.sqrt(sum(v * v for v in by.values())),
                win=100 * sum(1 for t in x if t['r'] > 0) / n)


def f(c, weeks):
    if not c:
        return 'n    0'
    return (f"n {c['n']:4d} {c['n'] / weeks:4.1f}/wk  in profit {c['win']:3.0f}%  mean {c['mean']:+.3f}R  "
            f"t {c['t']:+5.2f}  sum {c['sum']:+7.1f}R")


def part(x, split):
    return [t for t in x if t['split'] == split]


def by_day(x):
    out = {}
    for t in x:
        out[t['day']] = out.get(t['day'], 0.0) + t['r']
    return out


def against(x, base, split):
    a, b = by_day(part(x, split)), by_day(part(base, split))
    days = sorted(set(a) | set(b))
    d = [a.get(k, 0.0) - b.get(k, 0.0) for k in days]
    n = len(d)
    mean = sum(d) / n
    sd = math.sqrt(sum((v - mean) ** 2 for v in d) / (n - 1))
    t = mean / (sd / math.sqrt(n)) if sd > 0 else 0.0
    p = 0.5 * math.erfc(t / math.sqrt(2))
    changed = sum(1 for v in d if abs(v) > 1e-9)
    return f"total {sum(d):+7.1f}R over {n} days ({changed} differ)  t {t:+5.2f}  p {p:.3f}", sum(d), p


# ---------------- R1 ----------------
runs = {v: load(f'traded-{v}.jsonl') for v in VARIANTS}
runs = {v: x for v, x in runs.items() if x is not None}
if 'current' in runs:
    print('R1: the stop after the fill (intraday, London open, the four traded instruments, full replays)\n')
    for v, x in runs.items():
        print(f'  {v}')
        for split in SPLITS:
            print(f"    {split:10} {f(cl(part(x, split)), WEEKS[split])}")
    print('\n  against current, by fill day (variant minus current; p one-sided for "the variant is better"):')
    for v, x in runs.items():
        if v == 'current':
            continue
        res = {s: against(x, runs['current'], s) for s in SPLITS}
        passed = res['train'][1] > 0 and res['train'][2] < 0.05 and res['validation'][1] > 0
        for s in SPLITS:
            print(f"    {v:16} {s:10} {res[s][0]}")
        print(f"    {v:16} {'PASSES' if passed else 'does not pass'}")

    # what became of the fills that showed +1R under the current rule
    cur = runs['current']
    print('\n  the current rule: what became of a fill, by the best open result it showed (mfe, in R)')
    edges = [(None, 0.5, 'under +0.5R'), (0.5, 1.0, '+0.5R to +1R'), (1.0, 1.5, '+1R to +1.5R'),
             (1.5, None, '+1.5R and more')]
    for split in SPLITS:
        x = part(cur, split)
        print(f'    {split} ({len(x)} fills)')
        for lo, hi, label in edges:
            g = [t for t in x if (lo is None or t.get('mfe', 0) >= lo) and (hi is None or t.get('mfe', 0) < hi)]
            if not g:
                continue
            n = len(g)
            share = lambda o: 100 * sum(1 for t in g if t['outcome'] == o) / n
            mean_r = sum(t['r'] for t in g) / n
            back = sum(t.get('mfe', 0) - t['r'] for t in g) / n
            print(f"      {label:15} {n:4d} ({100 * n / len(x):3.0f}%)  target {share('tp'):3.0f}%  lock {share('be'):3.0f}%  "
                  f"trailed stop {share('trail'):3.0f}%  first stop {share('sl'):3.0f}%  mean {mean_r:+.2f}R  "
                  f"given back from the best point {back:.2f}R")
        reached = [t for t in x if t.get('mfe', 0) >= 1.0]
        if reached:
            n = len(reached)
            lock = [t for t in reached if t['outcome'] == 'be']
            print(f"      of the {n} that showed +1R: {100 * len(lock) / n:.0f}% closed at the lock, "
                  f"{100 * sum(1 for t in reached if t['outcome'] == 'trail') / n:.0f}% at a trailed stop, "
                  f"{100 * sum(1 for t in reached if t['outcome'] == 'tp') / n:.0f}% at the target; mean {sum(t['r'] for t in reached) / n:+.2f}R")
    print()

# ---------------- R2 ----------------
live, first = load('swing-live.jsonl'), load('swing-target-first.jsonl')
if live:
    print('R2: a waiting swing order and its target (EURUSD, GBPUSD, USDJPY; live rules, full replays)\n')
    for name, x in (('live rule', live), ('target-first', first)):
        if x is None:
            continue
        print(f'  {name}')
        for split in SPLITS:
            print(f"    {split:10} {f(cl(part(x, split)), WEEKS[split])}")
    if first is not None:
        res = {s: against(first, live, s) for s in SPLITS}
        for s in SPLITS:
            print(f"    target-first against the live rule, {s:10} {res[s][0]}")
        passed = res['train'][1] > 0 and res['train'][2] < 0.05 and res['validation'][1] > 0
        print(f"    target-first {'PASSES' if passed else 'does not pass'}")
    print('\n  fills of the live rule that came after the market had been to the target (description):')
    for split in SPLITS:
        x = part(live, split)
        late = [t for t in x if t.get('tpSeen')]
        rest = [t for t in x if not t.get('tpSeen')]
        a, b = cl(late), cl(rest)
        print(f"    {split:10} after the target: {len(late)} of {len(x)} ({100 * len(late) / max(1, len(x)):.0f}%)"
              + (f" mean {a['mean']:+.3f}R t {a['t']:+.2f}" if a else '')
              + (f"  |  the rest: mean {b['mean']:+.3f}R t {b['t']:+.2f}" if b else ''))

    def block(ms):
        d = datetime.fromtimestamp(ms / 1000, timezone.utc).astimezone(NY)
        m = d.hour * 60 + d.minute
        name = 'London' if 150 <= m < 480 else 'New York' if 480 <= m < 1020 else 'Asia'
        # the Asia block starts at 17:00 and belongs to the next New York day
        day = d.date().toordinal() + (1 if m >= 1020 else 0)
        return name, day

    print('\n  fills of the live rule by the session they came in (description):')
    for split in SPLITS:
        x = part(live, split)
        same = [t for t in x if block(t['setupTs']) == block(t['fillTs'])]
        later = [t for t in x if block(t['setupTs']) != block(t['fillTs'])]
        a, b = cl(same), cl(later)
        print(f"    {split:10} in the session of the first proposal: {len(same)} ({100 * len(same) / max(1, len(x)):.0f}%)"
              + (f" mean {a['mean']:+.3f}R t {a['t']:+.2f}" if a else '')
              + f"  |  in a later session: {len(later)}" + (f" mean {b['mean']:+.3f}R t {b['t']:+.2f}" if b else ''))
