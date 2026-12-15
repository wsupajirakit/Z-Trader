"""Addendum R3 of tools/research/plan.md: XAUUSD intraday next to the three pairs, from saved full
replays (a description; no new replay).

  python3 -I tools/replay/gold_by_session.py "<name>=<trades .jsonl>" ["<name>=<trades .jsonl>" ...]

  London open    = the K0 replay of addendum K (--intraday-window 150-420, the rule as it trades)
  New York open  = the A09 replay of addendum P

Per session: every instrument by period, gold by side and by year, gold's stop distance, and what a
trade costs in R (the spread and commission the replay charges). Training 2018-2022, validation
2023-2024; 2025-2026 is not read. t is clustered by UTC fill day.
"""
import json, math, sys
from collections import defaultdict
from datetime import datetime, timezone
from statistics import median

# as tools/replay/ta_replay.js charges them
SPREAD = {'EURUSD': 0.00002, 'GBPUSD': 0.00003, 'USDJPY': 0.003, 'XAUUSD': 0.15}
COMMISSION = 0.00006
PERIODS = ('train', 'validation')


def load(path):
    out = []
    for line in open(path):
        o = json.loads(line)
        if o.get('fillTs') is None or o.get('r') is None:
            continue
        d = datetime.fromtimestamp(o['fillTs'] / 1000, timezone.utc)
        if d.year > 2024:
            continue
        o['_day'] = d.strftime('%Y-%m-%d')
        o['_year'] = d.year
        o['_period'] = 'train' if d.year <= 2022 else 'validation'
        out.append(o)
    return out


def stat(rows):
    if not rows:
        return 'n    0'
    days = defaultdict(float)
    for o in rows:
        days[o['_day']] += o['r']
    n = len(rows)
    total = sum(o['r'] for o in rows)
    v = list(days.values())
    t = 0.0
    if len(v) > 1:
        m = sum(v) / len(v)
        sd = math.sqrt(sum((x - m) ** 2 for x in v) / (len(v) - 1))
        t = m / (sd / math.sqrt(len(v))) if sd else 0.0
    win = sum(1 for o in rows if o['r'] > 0) / n
    return f'n {n:4d}  in profit {win * 100:3.0f}%  mean {total / n:+.3f}R  t {t:+.2f}  sum {total:+7.1f}R'


for arg in sys.argv[1:]:
    name, path = arg.split('=', 1)
    rows = load(path)
    print(f'\n{name}: intraday by instrument')
    for sym in sorted({o['symbol'] for o in rows}):
        for per in PERIODS:
            print(f'  {sym:7s} {per:10s} {stat([o for o in rows if o["symbol"] == sym and o["_period"] == per])}')
    gold = [o for o in rows if o['symbol'] == 'XAUUSD']
    if not gold:
        continue
    print(f'{name}: XAUUSD by side')
    for side, d in (('buy', 1), ('sell', -1)):
        for per in PERIODS:
            print(f'  {side:5s} {per:10s} {stat([o for o in gold if o["dir"] == d and o["_period"] == per])}')
    print(f'{name}: XAUUSD by year')
    for y in range(2018, 2025):
        print(f'  {y}  {stat([o for o in gold if o["_year"] == y])}')
    stops = sorted(abs(o['entry'] - o['sl']) for o in gold)
    print(f'{name}: XAUUSD stop distance, median ${median(stops):.2f}, 90th percentile ${stops[int(len(stops) * 0.9)]:.2f}')
    print(f'{name}: cost of a trade in R (spread + commission), and the mean before it')
    for sym in sorted({o['symbol'] for o in rows}):
        v = [o for o in rows if o['symbol'] == sym and sym in SPREAD]
        if not v:
            continue
        cost = sum((SPREAD[sym] + COMMISSION * o['entry']) / o['risk'] for o in v) / len(v)
        mean = sum(o['r'] for o in v) / len(v)
        print(f'  {sym:7s} n {len(v):4d}  cost {cost:.3f}R  mean after cost {mean:+.3f}R  before cost {mean + cost:+.3f}R')
