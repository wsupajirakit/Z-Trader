"""Addendum S of tools/research/plan.md: why gold loses under the intraday rule, and what would change it.

  python3 -I tools/replay/gold_why.py <dir-s> <london-four-instruments.jsonl> <XAUUSD_M5.json[.gz]>

<dir-s> holds full replays written by ta_replay.js (--modes intraday --symbols XAUUSD
--sessions london,new-york-open --max-open 4):
  g0.jsonl                    the rule as it trades, --to 2024-12-31
  day-trend-20.jsonl, -60     --day-trend XAUUSD=<n>, --to 2024-12-31
  manage-<variant>.jsonl      --manage ratchet50 | ratchet50-early | near-target | stall-6h | day-flat, --to 2024-12-31
  g0-full.jsonl               the rule as it trades, the whole history
  with-flow-full.jsonl        --only-side XAUUSD.london=sell,XAUUSD.new-york-open=buy, the whole history
  day-trend-60-full.jsonl     --day-trend XAUUSD=60, the whole history
and, for S2 (sections left out when a file is missing): day-trend-40 / -90 / -120 / -250.jsonl, and
pairs-g0 / pairs-trend-60 / untuned-g0 / untuned-trend-60.jsonl (the same rule on other instruments,
without and with --day-trend <each>=60, --to 2024-12-31).
<london-four-instruments.jsonl> is the full replay of the four traded instruments at the London open
with the best open result of every trade in it (addendum R: traded-current.jsonl).

S1: every variant against G0 by the R of each UTC fill day (variant minus G0, over the days either
has a fill), one-sided p. S0: how the trades end, gold's drift by part of the New York day in the
5-minute bars, and gold's stop by year. Training 2018-2022, validation 2023-2024; 2025-2026 are the
spent years and are read for the one variant registered on them and as a description of G0.
"""
import gzip, json, math, os, sys
from collections import defaultdict
from datetime import datetime, timedelta, timezone
from statistics import median
from zoneinfo import ZoneInfo

SRC, LONDON4, BARS = sys.argv[1], sys.argv[2], sys.argv[3]
T_VAL, T_SPENT = 1672531200000, 1735689600000  # 1 Jan 2023, 1 Jan 2025 (UTC)
FILLED = ('tp', 'sl', 'be', 'trail', 'time')
NY = ZoneInfo('America/New_York')
PERIODS = ('train', 'validation', 'spent')
NAMES = {'train': 'training 2018-2022', 'validation': 'validation 2023-2024', 'spent': '2025-2026 (spent)'}
SESSIONS = (('london', 'London open'), ('new-york-open', 'New York open'))


def period(ts):
    return 'train' if ts < T_VAL else 'validation' if ts < T_SPENT else 'spent'


def load(path):
    if not os.path.exists(path):
        return None
    out = []
    for line in open(path):
        t = json.loads(line)
        if t.get('outcome') not in FILLED:
            continue
        # the replay stops tracking the open result on the bar that closes the trade: a trade that
        # closed at its target was at the target
        if t['outcome'] == 'tp':
            t['mfe'] = max(t.get('mfe', 0), abs(t['tp'] - t['entry']) / t['risk'])
        t['day'] = t['fillTs'] // 86_400_000
        t['period'] = period(t['fillTs'])
        t['year'] = datetime.fromtimestamp(t['fillTs'] / 1000, timezone.utc).year
        out.append(t)
    return out


def run(name):
    return load(os.path.join(SRC, name))


def stat(x):
    n = len(x)
    if n < 2:
        return f'n {n:4d}'
    s = sum(t['r'] for t in x)
    by = defaultdict(float)
    for t in x:
        by[t['day']] += t['r']
    t_ = s / math.sqrt(sum(v * v for v in by.values()))
    win = 100 * sum(1 for t in x if t['r'] > 0) / n
    return f'n {n:4d}  in profit {win:3.0f}%  mean {s / n:+.3f}R  t {t_:+5.2f}  sum {s:+7.1f}R'


def mean_r(x):
    return sum(t['r'] for t in x) / len(x) if x else 0.0


def part(x, p):
    return [t for t in x if t['period'] == p]


def against(x, base, p):
    a, b = defaultdict(float), defaultdict(float)
    for t in part(x, p):
        a[t['day']] += t['r']
    for t in part(base, p):
        b[t['day']] += t['r']
    days = sorted(set(a) | set(b))
    d = [a.get(k, 0.0) - b.get(k, 0.0) for k in days]
    n = len(d)
    if n < 2:
        return 'no days', 0.0, 1.0
    mean = sum(d) / n
    sd = math.sqrt(sum((v - mean) ** 2 for v in d) / (n - 1))
    t = mean / (sd / math.sqrt(n)) if sd > 0 else 0.0
    p_ = 0.5 * math.erfc(t / math.sqrt(2))
    changed = sum(1 for v in d if abs(v) > 1e-9)
    return f'total {sum(d):+7.1f}R over {n} days ({changed} differ)  t {t:+5.2f}  p {p_:.3f}', sum(d), p_


# ---------------- S1 ----------------
g0 = run('g0.jsonl')
if g0:
    print('S1: XAUUSD intraday, London open + New York open, full replays\n')
    print('  G0, the rule as it trades')
    for p in ('train', 'validation'):
        print(f'    {NAMES[p]:22} {stat(part(g0, p))}')
        for key, name in SESSIONS:
            print(f'      {name:20} {stat([t for t in part(g0, p) if t.get("session") == key])}')
    variants = ['day-trend-20', 'day-trend-60', 'manage-ratchet50', 'manage-ratchet50-early', 'manage-near-target',
                'manage-stall-6h', 'manage-day-flat']
    print('\n  S1a, S1b: variants, and each against G0 by fill day (p one-sided for "the variant is better")')
    for v in variants:
        x = run(f'{v}.jsonl')
        if x is None:
            continue
        print(f'  {v}')
        res = {}
        for p in ('train', 'validation'):
            res[p] = against(x, g0, p)
            print(f'    {NAMES[p]:22} {stat(part(x, p))}')
            print(f'    {"":22} against G0: {res[p][0]}')
        ok = (res['train'][1] > 0 and res['train'][2] < 0.05 and res['validation'][1] > 0
              and mean_r(part(x, 'validation')) > 0)
        print(f'    {"PASSES" if ok else "does not pass"}')

full, flow = run('g0-full.jsonl'), run('with-flow-full.jsonl')
if full and flow:
    print('\n  S1c, with-flow (London open: sells only; New York open: buys only), the whole history')
    for p in PERIODS:
        res = against(flow, full, p)
        print(f'    {NAMES[p]:22} G0        {stat(part(full, p))}')
        print(f'    {"":22} with-flow {stat(part(flow, p))}')
        print(f'    {"":22} against G0: {res[0]}')
    res = against(flow, full, 'spent')
    ok = res[1] > 0 and res[2] < 0.05 and mean_r(part(flow, 'spent')) > 0
    print(f'    {"PASSES" if ok else "does not pass"} (judged on 2025-2026 alone, as registered)')
    print('\n  G0 in the spent years, by session and side (a description)')
    for y in (2025, 2026):
        for key, name in SESSIONS:
            for side, d in (('buy', 1), ('sell', -1)):
                x = [t for t in full if t['year'] == y and t.get('session') == key and t['dir'] == d]
                print(f'    {y} {name:14} {side:4} {stat(x)}')
    print('\n  G0 by year, both sessions')
    for y in range(2018, 2027):
        print(f'    {y}  {stat([t for t in full if t["year"] == y])}')

# ---------------- S0a ----------------
def ends(x):
    n = len(x)
    if not n:
        return 'n    0'
    failed = sum(1 for t in x if t['outcome'] == 'sl' and t.get('mfe', 0) < 0.5)
    showed = sum(1 for t in x if t.get('mfe', 0) >= 1)
    target = sum(1 for t in x if t['outcome'] == 'tp')
    hours = median((t['exitTs'] - t['fillTs']) / 3_600_000 for t in x)
    night = []
    for t in x:
        f = datetime.fromtimestamp(t['fillTs'] / 1000, NY)
        five = f.replace(hour=17, minute=0, second=0, microsecond=0)
        if f >= five:
            five += timedelta(days=1)
        if t['exitTs'] / 1000 > five.timestamp():
            night.append(t)
    return (f'n {n:4d}  stopped without +0.5R {100 * failed / n:3.0f}%  showed +1R {100 * showed / n:3.0f}%  '
            f'at target {100 * target / n:3.0f}%  best open {sum(t.get("mfe", 0) for t in x) / n:+.2f}R  '
            f'held {hours:4.1f} h (median)  past 17:00 NY {100 * len(night) / n:3.0f}% at {mean_r(night):+.3f}R')


four = load(LONDON4)
if four:
    print('\nS0a: how the trades end (full replays with the best open result of every trade)\n')
    print('  London open, the four instruments')
    for sym in sorted({t['symbol'] for t in four}):
        for p in ('train', 'validation'):
            print(f'    {sym:7} {p:10} {ends([t for t in four if t["symbol"] == sym and t["period"] == p])}')
if g0:
    print('  XAUUSD from G0, by session')
    for key, name in SESSIONS:
        for p in ('train', 'validation'):
            print(f'    {name:14} {p:10} {ends([t for t in part(g0, p) if t.get("session") == key])}')

# ---------------- S0b ----------------
print('\nS0b: gold by part of the New York day, 5-minute bars (mean log return in basis points a day, t over days, sum in %)\n')
raw = gzip.open(BARS).read() if BARS.endswith('.gz') else open(BARS, 'rb').read()
bars = json.loads(raw)
ts = [b[0] for b in bars]
close = [b[4] for b in bars]
import bisect


def price_at(when):
    """the close of the last 5-minute bar finished by `when` (None if that bar is more than an hour old)"""
    ms = int(when.timestamp() * 1000)
    i = bisect.bisect_right(ts, ms - 300_000) - 1
    if i < 0 or ms - (ts[i] + 300_000) > 3_600_000:
        return None
    return close[i]


BLOCKS = (('Asia 18:05-02:30', (-1, 18, 5), (0, 2, 30)), ('London morning 02:30-08:00', (0, 2, 30), (0, 8, 0)),
          ('New York 08:00-16:55', (0, 8, 0), (0, 16, 55)))
by = defaultdict(lambda: defaultdict(list))
day = datetime.fromtimestamp(ts[0] / 1000, NY).date() + timedelta(days=2)
last = datetime.fromtimestamp(ts[-1] / 1000, NY).date()
while day <= last:
    if day.weekday() < 5:
        for name, a, b in BLOCKS:
            pa = price_at(datetime(day.year, day.month, day.day, a[1], a[2], tzinfo=NY) + timedelta(days=a[0]))
            pb = price_at(datetime(day.year, day.month, day.day, b[1], b[2], tzinfo=NY) + timedelta(days=b[0]))
            if pa and pb:
                by[name][day.year].append(math.log(pb / pa))
    day += timedelta(days=1)


def drift(v):
    n = len(v)
    if n < 2:
        return 'n   0'
    m = sum(v) / n
    sd = math.sqrt(sum((x - m) ** 2 for x in v) / (n - 1))
    return f'{m * 1e4:+6.2f} bp  t {m / (sd / math.sqrt(n)):+5.2f}  sum {100 * sum(v):+6.1f}%'


for name, _, _ in BLOCKS:
    print(f'  {name}')
    for label, years in (('2018-2022', range(2018, 2023)), ('2023-2024', range(2023, 2025)), ('2025-2026', range(2025, 2027))):
        print(f'    {label}  {drift([x for y in years for x in by[name][y]])}')
    print('    ' + '  '.join(f'{y} {100 * sum(by[name][y]):+5.1f}%' for y in range(2018, 2027)))

# ---------------- S0c ----------------
if full:
    print("\nS0c: gold's stop in the replay by year (G0): median in dollars and as a share of the price; 0.01 lot risks that many dollars\n")
    for y in range(2018, 2027):
        x = [t for t in full if t['year'] == y]
        if not x:
            continue
        d = sorted(abs(t['entry'] - t['sl']) for t in x)
        share = median(abs(t['entry'] - t['sl']) / t['entry'] for t in x)
        print(f'    {y}  n {len(x):3d}  median ${median(d):6.2f}  90th percentile ${d[int(0.9 * (len(d) - 1))]:6.2f}  {100 * share:.2f}% of the price')

# ---------------- S2 ----------------
if g0 and run('day-trend-40.jsonl') is not None:
    print('\nS2a: the lookback of the daily trend on gold, each against G0 by fill day (a description)\n')
    for n in (20, 40, 60, 90, 120, 250):
        x = run(f'day-trend-{n}.jsonl')
        if x is None:
            continue
        res = {p: against(x, g0, p) for p in ('train', 'validation')}
        both = res['train'][1] > 0 and res['validation'][1] > 0
        print(f'  {n:3d} days')
        for p in ('train', 'validation'):
            print(f'    {NAMES[p]:22} {stat(part(x, p))}')
            print(f'    {"":22} against G0: {res[p][0]}')
        print(f'    {"higher than G0 in both periods" if both else "not higher in both periods"}')

for label, base_name, var_name in (('the three traded pairs', 'pairs-g0.jsonl', 'pairs-trend-60.jsonl'),
                                   ('the seven untuned pairs', 'untuned-g0.jsonl', 'untuned-trend-60.jsonl')):
    base, var = run(base_name), run(var_name)
    if base is None or var is None:
        continue
    print(f'\nS2b: the 60-day trend side on {label}, London open + New York open, against their own baseline\n')
    for p in ('train', 'validation'):
        res = against(var, base, p)
        print(f'  pooled  {NAMES[p]:22} baseline {stat(part(base, p))}')
        print(f'          {"":22} trend-60 {stat(part(var, p))}')
        print(f'          {"":22} against the baseline: {res[0]}')
    for sym in sorted({t['symbol'] for t in base}):
        b, v = [t for t in base if t['symbol'] == sym], [t for t in var if t['symbol'] == sym]
        for p in ('train', 'validation'):
            res = against(v, b, p)
            print(f'  {sym:7} {p:10} baseline {mean_r(part(b, p)):+.3f}R (n {len(part(b, p))})  trend-60 {mean_r(part(v, p)):+.3f}R (n {len(part(v, p))})  {res[0]}')
