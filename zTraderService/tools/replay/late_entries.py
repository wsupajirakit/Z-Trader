"""Addendum N4 of tools/research/plan.md: the trades an account takes that the rule alone would not have.

  python3 -I tools/replay/late_entries.py <standard intraday.jsonl> <dir of ta_replay --accounts-trades>

The loop checks its slots before it runs the rule. A round that finds them full does not see the
break, so the break is not used up for the day, and a later round with a free slot trades it at
another price. The rule on its own (the standard replay) trades the first signal or nothing. Here
every fill of an account run is "on time" when the standard replay has a signal for that
instrument at that moment, and "late" otherwise. Train 2018-2022, validation 2023-2024, by fill
time; 2025-2026 is not read. t is day-clustered. Reported only: no decision hangs on it.
"""
import json, math, os, sys

FILLED = ('tp', 'sl', 'be', 'trail', 'time')
T_VAL, T_TEST = 1672531200000, 1735689600000
DAY = 86_400_000

standard = set()
for line in open(sys.argv[1]):
    t = json.loads(line)
    standard.add((t['symbol'], t['mode'], t['signalTs']))


def cl(xs):
    n = len(xs)
    s = sum(t['r'] for t in xs)
    by = {}
    for t in xs:
        by[t['fillTs'] // DAY] = by.get(t['fillTs'] // DAY, 0.0) + t['r']
    ss = math.sqrt(sum(v * v for v in by.values()))
    return f"n {n:5d}  mean {s / n if n else float('nan'):+.3f}R  t {s / ss if ss else float('nan'):+5.1f}"


for name in sorted(os.listdir(sys.argv[2])):
    fills = []
    for line in open(os.path.join(sys.argv[2], name)):
        t = json.loads(line)
        if t.get('outcome') in FILLED and t['mode'] == 'intraday' and t['fillTs'] < T_TEST:
            t['late'] = (t['symbol'], t['mode'], t['signalTs']) not in standard
            fills.append(t)
    if not fills:
        continue
    late = sum(1 for t in fills if t['late'])
    print(f"{name[:-6]}: {late} of {len(fills)} intraday fills are late ({100 * late / len(fills):.0f}%)")
    for split, a, b in (('train', 0, T_VAL), ('validation', T_VAL, T_TEST)):
        xs = [t for t in fills if a <= t['fillTs'] < b]
        print(f"    {split:10} on time: {cl([t for t in xs if not t['late']])}    late: {cl([t for t in xs if t['late']])}")
