"""Addendum M of tools/research/plan.md: what the trades are worth that the intraday EMA200(1h) filter refuses.

  python3 -I tools/replay/filter_off.py <dir with the filter off> <dir with the baseline> [--test]

<dir with the filter off> holds traded-noema.jsonl and untuned-noema.jsonl:
  ta_replay.js --modes intraday --max-open 4 --tune intradayEma200Filter=false --out ...
<dir with the baseline> holds traded-150-420.jsonl and untuned-150-420.jsonl (addendum K, the same command
without --tune). The refused trades are the fills of the first that the second does not have (same symbol and
signal time). Training 2018-2022, validation 2023-2024; 2025-2026 only with --test.
"""
import json, math, os, sys

OFF, BASE = sys.argv[1], sys.argv[2]
TEST = '--test' in sys.argv
T_VAL, T_TEST = 1672531200000, 1735689600000
FILLED = ('tp', 'sl', 'be', 'trail', 'time')
SPLITS = ('train', 'validation') + (('2025-26',) if TEST else ())
WEEKS = {'train': (T_VAL - 1519862400000) / 604_800_000, 'validation': (T_TEST - T_VAL) / 604_800_000, '2025-26': 99.0}


def load(path):
    out = []
    for line in open(path):
        t = json.loads(line)
        if t.get('outcome') not in FILLED:
            continue
        t['day'] = t['fillTs'] // 86_400_000
        t['split'] = 'train' if t['fillTs'] < T_VAL else 'validation' if t['fillTs'] < T_TEST else '2025-26'
        out.append(t)
    return out


def cl(x):
    n = len(x)
    s = sum(t['r'] for t in x)
    by = {}
    for t in x:
        by[t['day']] = by.get(t['day'], 0.0) + t['r']
    return dict(n=n, sum=s, mean=s / n if n else float('nan'), t=s / math.sqrt(sum(v * v for v in by.values())) if by else float('nan'),
                win=100 * sum(1 for t in x if t['r'] > 0) / n if n else float('nan'))


f = lambda c: f"n {c['n']:5d}  total {c['sum']:+8.1f}R  mean {c['mean']:+.3f}R  t {c['t']:+5.1f}  win {c['win']:3.0f}%"
cells = {}
for g in ('traded', 'untuned'):
    off = load(os.path.join(OFF, f'{g}-noema.jsonl'))
    base = load(os.path.join(BASE, f'{g}-150-420.jsonl'))
    have = {(t['symbol'], t['signalTs']) for t in base}
    print(f'\n{g}')
    for sp in SPLITS:
        a = [t for t in off if t['split'] == sp]
        b = [t for t in base if t['split'] == sp]
        refused = [t for t in a if (t['symbol'], t['signalTs']) not in have]
        cells[(g, sp)] = (cl(refused), cl(b))
        print(f"  {sp:10} with the filter    {f(cl(b))}   {len(b) / WEEKS[sp]:4.1f} fills/wk")
        print(f"  {sp:10} without it         {f(cl(a))}   {len(a) / WEEKS[sp]:4.1f} fills/wk")
        print(f"  {sp:10} the refused trades {f(cl(refused))}")

tr, va = cells[('traded', 'train')][0], cells[('traded', 'validation')][0]
ut, uv = cells[('untuned', 'train')], cells[('untuned', 'validation')]
profitable = tr['mean'] > 0 and tr['t'] >= 2.0 and va['mean'] > 0 and va['t'] >= 1.65 and ut[0]['mean'] > 0 and uv[0]['mean'] > 0
no_cost = tr['sum'] >= 0 and va['sum'] >= 0 and ut[0]['mean'] >= ut[1]['mean'] and uv[0]['mean'] >= uv[1]['mean']
print(f"\nprofitable: {'yes' if profitable else 'no'} · more fills at no measured cost: {'yes' if no_cost else 'no'}"
      f"  ->  {'the filter goes' if profitable or no_cost else 'the filter stays'}")
