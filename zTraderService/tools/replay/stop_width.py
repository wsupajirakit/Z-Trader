"""Addendum L3 of tools/research/plan.md: does a wider intraday stop at the same reward ratio earn more per unit of risk?

  python3 -I tools/replay/stop_width.py <dir> [--test]

<dir> holds one full replay per exit shape and group, written by
  ta_replay.js --modes intraday --max-open 4 --exit intraday=<target>:<stop> --out <dir>/<group>-<target>-<stop>.jsonl
with <group> = traded (EURUSD, GBPUSD, USDJPY, XAUUSD) or untuned (the seven cloned pairs).

Reason for the test: commission and spread are a fixed number of pips and the lot follows the stop, so
a stop twice as far halves the cost of a trade in R. R is the money at risk, so mean R compares across
shapes. The t of a variant against the control is day-clustered on the daily differences of the R sums
(both replays trade the same days). 2025-2026 only with --test, for a variant that has passed.
"""
import json, math, os, sys

SRC = sys.argv[1]
TEST = '--test' in sys.argv
T_VAL, T_TEST = 1672531200000, 1735689600000
FILLED = ('tp', 'sl', 'be', 'trail', 'time')
CONTROL = ('1.9', '1')
VARIANTS = [('2.85', '1.5'), ('3.8', '2')]
SPLITS = ('train', 'validation') + (('2025-26',) if TEST else ())


def load(group, shape):
    out = []
    for line in open(os.path.join(SRC, f'{group}-{shape[0]}-{shape[1]}.jsonl')):
        t = json.loads(line)
        if t.get('outcome') not in FILLED:
            continue
        t['day'] = t['fillTs'] // 86_400_000
        t['split'] = 'train' if t['fillTs'] < T_VAL else 'validation' if t['fillTs'] < T_TEST else '2025-26'
        out.append(t)
    return out


def days(x):
    by = {}
    for t in x:
        by[t['day']] = by.get(t['day'], 0.0) + t['r']
    return by


def cl(x):
    n = len(x)
    s = sum(t['r'] for t in x)
    by = days(x)
    return dict(n=n, sum=s, mean=s / n if n else float('nan'), t=s / math.sqrt(sum(v * v for v in by.values())) if by else float('nan'),
                win=100 * sum(1 for t in x if t['r'] > 0) / n if n else float('nan'))


def against(v, c):
    """mean R of the variant minus the control's, and the day-clustered t of the daily differences"""
    a, b = days(v), days(c)
    d = [a.get(k, 0.0) - b.get(k, 0.0) for k in set(a) | set(b)]
    s = sum(d)
    return cl(v)['mean'] - cl(c)['mean'], s / math.sqrt(sum(x * x for x in d)) if any(d) else float('nan'), s


runs = {(g, s): load(g, s) for g in ('traded', 'untuned') for s in [CONTROL] + VARIANTS}
name = lambda s: f'target {s[0]} x, stop {s[1]} x the rule\'s stop distance'
passed = []
for shape in [CONTROL] + VARIANTS:
    print(f"\n{name(shape)}{'  (control)' if shape == CONTROL else ''}")
    verdict = []
    for g in ('traded', 'untuned'):
        for sp in SPLITS:
            v = [t for t in runs[(g, shape)] if t['split'] == sp]
            c = cl(v)
            line = f"  {g:8} {sp:10} n {c['n']:5d}  total {c['sum']:+8.1f}R  mean {c['mean']:+.3f}R  t {c['t']:+5.1f}  win {c['win']:3.0f}%"
            if shape != CONTROL:
                d, t, tot = against(v, [x for x in runs[(g, CONTROL)] if x['split'] == sp])
                line += f"   against the control: {d:+.3f}R a trade, {tot:+7.1f}R in all, t {t:+5.1f}"
                if sp in ('train', 'validation'):
                    verdict.append((g, sp, d, t, c['mean']))
            print(line)
    if shape != CONTROL:
        get = {(g, sp): (d, t, m) for g, sp, d, t, m in verdict}
        steps = [
            ('training t >= 2.24', get[('traded', 'train')][0] > 0 and get[('traded', 'train')][1] >= 2.24),
            ('validation t >= 1.65', get[('traded', 'validation')][0] > 0 and get[('traded', 'validation')][1] >= 1.65),
            ('untuned above the control', get[('untuned', 'train')][0] > 0 and get[('untuned', 'validation')][0] > 0),
            ('above 0R itself', get[('traded', 'train')][2] > 0 and get[('traded', 'validation')][2] > 0),
        ]
        ok = all(v for _, v in steps)
        print('  ' + ' · '.join(f"{n}: {'yes' if v else 'no'}" for n, v in steps) + f"  ->  {'PASSES' if ok else 'does not pass'}")
        if ok:
            passed.append(name(shape))
print('\nPassed: ' + (', '.join(passed) if passed else 'none — the intraday stop and target stay as the rule sets them'))
