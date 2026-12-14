"""Addendum Q of tools/research/plan.md: several intraday sessions at once.

  python3 -I tools/replay/session_mix.py <dir-q> --p <dir-p>

<dir-q> holds full replays written by ta_replay.js --modes intraday --max-open 4 --sessions <list>
--overlap <rule> --out ...:
  q1-<rule>.jsonl                    Pre-London + London open + London midday under each overlap rule (traded)
  q2-<traded|untuned>-<bundle>.jsonl bundles london, london-ny, opens, all
<dir-p> holds the single-session replays of addendum P (traded-A??.jsonl, control-k0.jsonl).

Q1: each rule against "classic" by the R of each UTC fill day (rule minus classic, over the days either
has a fill). Q2: every bundle and every session inside it, beside that session's result alone.
Training 2018-2022, validation 2023-2024; 2025-2026 is not read.
"""
import json, math, os, sys

SRC = sys.argv[1]
P_DIR = sys.argv[sys.argv.index('--p') + 1] if '--p' in sys.argv else None
T_VAL, T_TEST = 1672531200000, 1735689600000
FILLED = ('tp', 'sl', 'be', 'trail', 'time')
WEEKS = {'train': 5 * 52.18, 'validation': 2 * 52.18}
SPLITS = ('train', 'validation')
RULES = ('classic', 'first', 'last', 'both')
BUNDLES = [('london', 'London open alone'), ('london-ny', 'London open + New York open'),
           ('opens', 'Asia open + London open + New York open'), ('all', 'all eight sessions')]
SESSIONS = ['asia-open', 'asia-midday', 'pre-london', 'london', 'london-midday', 'new-york-open',
            'new-york-afternoon', 'new-york-close']
ALONE = {'asia-open': 'A18', 'asia-midday': 'A21', 'pre-london': 'A00', 'london-midday': 'A06',
         'new-york-open': 'A09', 'new-york-afternoon': 'A12', 'new-york-close': 'A15'}


def load(path):
    out = []
    for line in open(path):
        t = json.loads(line)
        if t.get('outcome') not in FILLED or t['fillTs'] >= T_TEST:
            continue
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
        return 'n    0' + ' ' * 46
    return f"n {c['n']:4d} {c['n'] / weeks:4.1f}/wk  mean {c['mean']:+.3f}R  t {c['t']:+5.2f}  sum {c['sum']:+7.1f}R"


def part(x, split, session=None):
    return [t for t in x if t['split'] == split and (session is None or t.get('session') == session)]


def by_day(x):
    out = {}
    for t in x:
        out[t['day']] = out.get(t['day'], 0.0) + t['r']
    return out


# ---------------- Q1 ----------------
q1 = {r: load(os.path.join(SRC, f'q1-{r}.jsonl')) for r in RULES if os.path.exists(os.path.join(SRC, f'q1-{r}.jsonl'))}
if q1:
    print('Q1: Pre-London + London open + London midday together, by who trades a minute two of them cover (traded four)\n')
    for r, x in q1.items():
        print(f'  {r}')
        for split in SPLITS:
            row = ' · '.join(f"{s} {c['n']} at {c['mean']:+.3f}R" for s in SESSIONS for c in [cl(part(x, split, s))] if c)
            print(f"    {split:10} {f(cl(part(x, split)), WEEKS[split])}   [{row}]")
    if 'classic' in q1:
        print('\n  against classic, by fill day (rule minus classic; p one-sided for "the rule is better"):')
        for r, x in q1.items():
            if r == 'classic':
                continue
            for split in SPLITS:
                a, b = by_day(part(x, split)), by_day(part(q1['classic'], split))
                days = sorted(set(a) | set(b))
                d = [a.get(k, 0.0) - b.get(k, 0.0) for k in days]
                changed = sum(1 for v in d if abs(v) > 1e-9)
                n = len(d)
                mean = sum(d) / n
                sd = math.sqrt(sum((v - mean) ** 2 for v in d) / (n - 1))
                t = mean / (sd / math.sqrt(n)) if sd > 0 else 0.0
                p = 0.5 * math.erfc(t / math.sqrt(2))
                print(f"    {r:6} {split:10} total {sum(d):+7.1f}R over {n} days ({changed} differ)  t {t:+5.2f}  p {p:.3f}")
    print()

# ---------------- Q2 ----------------
alone = {}
if P_DIR:
    for s, blk in ALONE.items():
        path = os.path.join(P_DIR, f'traded-{blk}.jsonl')
        if os.path.exists(path):
            alone[s] = load(path)
    k0 = os.path.join(P_DIR, 'control-k0.jsonl')
    if os.path.exists(k0):
        alone['london'] = load(k0)

print('Q2: several sessions at once (full replays; "alone" = the same session replayed by itself, addendum P)\n')
for key, title in BUNDLES:
    tp, up = os.path.join(SRC, f'q2-traded-{key}.jsonl'), os.path.join(SRC, f'q2-untuned-{key}.jsonl')
    if not os.path.exists(tp):
        continue
    x = load(tp)
    u = load(up) if os.path.exists(up) else []
    print(f'{title}')
    for split in SPLITS:
        print(f"  traded   {split:10} {f(cl(part(x, split)), WEEKS[split])}")
    for split in SPLITS:
        print(f"  untuned  {split:10} {f(cl(part(u, split)), WEEKS[split])}")
    inside = [s for s in SESSIONS if any(t.get('session') == s for t in x)]
    if len(inside) > 1:
        for s in inside:
            for split in SPLITS:
                c = cl(part(x, split, s))
                a = cl([t for t in alone.get(s, []) if t['split'] == split])
                tail = f"   alone: n {a['n']} mean {a['mean']:+.3f}R sum {a['sum']:+.1f}R" if a else ''
                print(f"    {s:19} {split:10} {f(c, WEEKS[split])}{tail}")
        for split in SPLITS:
            tot = sum(c['sum'] for s in inside for c in [cl([t for t in alone.get(s, []) if t['split'] == split])] if c)
            cnt = sum(c['n'] for s in inside for c in [cl([t for t in alone.get(s, []) if t['split'] == split])] if c)
            b = cl(part(x, split))
            print(f"    together {split:10} n {b['n']} sum {b['sum']:+.1f}R  |  the sessions alone, added up: n {cnt} sum {tot:+.1f}R")
    print()
