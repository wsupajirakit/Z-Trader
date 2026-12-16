"""Addendum T of tools/research/plan.md: a waiting order far from the price.

  python3 -I tools/replay/far_orders.py <dir-t> <history-dir>

<dir-t> holds full replays written by ta_replay.js:
  swing-live.jsonl        --modes swing --symbols EURUSD,GBPUSD,USDJPY --max-open 4
                          --cancel-stale swing,position --max-wait swing=720 --to 2024-12-31
  swing-far-<X>.jsonl     the same with --drop-far swing=<X> (1.0, 1.5)
<history-dir> holds the broker's bars (<SYMBOL>_M5.json.gz: ts, open, high, low, close, volume).

T1 (a description): a setup = the LIMIT orders of one symbol with the same first proposal, side
and entry. At every whole hour 1..11 after the first proposal at which it still waits, how far
the last 5-minute close is from the entry on the side the order waits on, in the order's stop
distances; the share of those setup-hours whose setup fills later; how long a setup waits; and
the fills by the largest distance seen before the fill. T2: each --drop-far variant against the live rule by the R of each
UTC fill day. T3 (part 3, the trade review's "out of reach" moment, which looks every minute): the
first 5-minute close, at least an hour after the first proposal and while the setup waits, at which
the distance is X or more; how many of those setups fill later and with what result. Training
2018-2022, validation 2023-2024; 2025-2026 is not read.
"""
import bisect, gzip, json, math, os, sys

SRC, HIST = sys.argv[1], sys.argv[2]
T_VAL, T_TEST = 1672531200000, 1735689600000
FILLED = ('tp', 'sl', 'be', 'trail', 'time')
SPLITS = ('train', 'validation')
HOUR = 3_600_000
D_CLASSES = [(0, 0.25, 'under 0.25'), (0.25, 0.5, '0.25-0.5'), (0.5, 1.0, '0.5-1'), (1.0, 1.5, '1-1.5'),
             (1.5, None, '1.5 and more')]
H_CLASSES = [(1, 2, 'hour 1-2'), (3, 5, 'hour 3-5'), (6, 8, 'hour 6-8'), (9, 11, 'hour 9-11')]


def split_of(ts):
    return 'train' if ts < T_VAL else 'validation'


def d_class(d):
    for lo, hi, label in D_CLASSES:
        if d >= lo and (hi is None or d < hi):
            return label
    return D_CLASSES[0][2]  # through the entry on the close: at the entry


def read(name):
    path = os.path.join(SRC, name)
    return [json.loads(line) for line in open(path)] if os.path.exists(path) else None


def fills(orders):
    out = []
    for t in orders:
        if t.get('outcome') in FILLED and t['fillTs'] < T_TEST:
            out.append(dict(t, day=t['fillTs'] // 86_400_000, split=split_of(t['fillTs'])))
    return out


def cl(x):
    n = len(x)
    if n < 2:
        return f'n {n:4d}'
    s = sum(t['r'] for t in x)
    by = {}
    for t in x:
        by[t['day']] = by.get(t['day'], 0.0) + t['r']
    t_ = s / math.sqrt(sum(v * v for v in by.values()))
    win = 100 * sum(1 for t in x if t['r'] > 0) / n
    return f'n {n:4d}  in profit {win:3.0f}%  mean {s / n:+.3f}R  t {t_:+5.2f}  sum {s:+7.1f}R'


def by_day(x, split):
    out = {}
    for t in x:
        if t['split'] == split:
            out[t['day']] = out.get(t['day'], 0.0) + t['r']
    return out


def against(x, base, split):
    a, b = by_day(x, split), by_day(base, split)
    days = sorted(set(a) | set(b))
    d = [a.get(k, 0.0) - b.get(k, 0.0) for k in days]
    n = len(d)
    mean = sum(d) / n
    sd = math.sqrt(sum((v - mean) ** 2 for v in d) / (n - 1))
    t = mean / (sd / math.sqrt(n)) if sd > 0 else 0.0
    p = 0.5 * math.erfc(t / math.sqrt(2))
    changed = sum(1 for v in d if abs(v) > 1e-9)
    return f'total {sum(d):+6.1f}R over {n} days ({changed} differ)  t {t:+5.2f}  p {p:.3f}', sum(d), p


live = read('swing-live.jsonl')
if live is None:
    sys.exit('swing-live.jsonl is missing')

# ---------------- T1 ----------------
bars = {}


def close_at(symbol, ts):
    """the close of the last 5-minute bar finished by ts"""
    if symbol not in bars:
        raw = json.load(gzip.open(os.path.join(HIST, f'{symbol}_M5.json.gz')))
        bars[symbol] = ([b[0] for b in raw], [b[4] for b in raw])
    tss, closes = bars[symbol]
    i = bisect.bisect_right(tss, ts - 300_000) - 1
    return closes[i] if i >= 0 else None


setups = {}
for o in live:
    if o['kind'] != 'LIMIT' or o['setupTs'] >= T_TEST:
        continue
    key = (o['symbol'], o['setupTs'], o['dir'])
    s = setups.setdefault(key, dict(symbol=o['symbol'], since=o['setupTs'], dir=o['dir'], entry=o['entry'],
                                    risk=abs(o['entry'] - o['sl']), end=o['exitTs'], fill=None))
    if o.get('outcome') in FILLED:
        s['fill'] = o
        s['end'] = o['fillTs']
    elif s['fill'] is None:
        s['end'] = max(s['end'], o['exitTs'])

cells = {}  # (split, h label, d label) -> [setup-hours, of which the setup fills later]
ever = {s: {} for s in SPLITS}  # split -> threshold -> [setups seen that far, of which filled later]
fill_by_far = {s: {} for s in SPLITS}
for s in setups.values():
    split = split_of(s['since'])
    far = None  # the largest distance seen at a whole hour while it waited
    seen = set()
    for h in range(1, 12):
        ts = s['since'] + h * HOUR
        if ts >= s['end']:
            break
        px = close_at(s['symbol'], ts)
        if px is None or not s['risk'] > 0:
            continue
        d = s['dir'] * (px - s['entry']) / s['risk']
        far = d if far is None else max(far, d)
        hl = next(label for lo, hi, label in H_CLASSES if lo <= h <= hi)
        c = cells.setdefault((split, hl, d_class(d)), [0, 0])
        c[0] += 1
        c[1] += 1 if s['fill'] else 0
        for thr in (1.0, 1.5):
            if d >= thr:
                seen.add(thr)
    for thr in seen:
        e = ever[split].setdefault(thr, [0, 0])
        e[0] += 1
        e[1] += 1 if s['fill'] else 0
    if s['fill']:
        label = 'filled within the first hour' if far is None else d_class(far)
        fill_by_far[split].setdefault(label, []).append(
            dict(s['fill'], day=s['fill']['fillTs'] // 86_400_000))

n_setups = {sp: sum(1 for s in setups.values() if split_of(s['since']) == sp) for sp in SPLITS}
n_filled = {sp: sum(1 for s in setups.values() if split_of(s['since']) == sp and s['fill']) for sp in SPLITS}
print('T1: a waiting swing LIMIT order by how far the market is from its entry (in its own stop distances)\n')
for sp in SPLITS:
    print(f'  {sp}: {n_setups[sp]} setups, {n_filled[sp]} filled ({100 * n_filled[sp] / n_setups[sp]:.0f}%)')
print('\n  setup-hours still waiting, and the share whose setup fills later (training | validation | both)')
print(f"  {'':10} " + ''.join(f'{label:>30}' for _, _, label in D_CLASSES))
for _, _, hl in H_CLASSES:
    row = f'  {hl:10} '
    for _, _, dl in D_CLASSES:
        a = cells.get(('train', hl, dl), [0, 0])
        b = cells.get(('validation', hl, dl), [0, 0])
        n, k = a[0] + b[0], a[1] + b[1]
        pct = lambda c: f'{100 * c[1] / c[0]:.0f}%' if c[0] else '-'
        row += f"{f'{n} hrs: {pct(a)} | {pct(b)} | {pct([n, k])}':>30}"
    print(row)
a, b = cells.get(('train', 'hour 6-8', '1-1.5'), [0, 0]), cells.get(('validation', 'hour 6-8', '1-1.5'), [0, 0])
print(f"\n  the owner's order (six hours old, 1.39 stop distances away) is in the cell hour 6-8, 1-1.5: "
      f"training {a[1]} of {a[0]} setup-hours filled later, validation {b[1]} of {b[0]}")
print('\n  how long a LIMIT setup waits: still waiting after so many hours, and of those that fill, filled by then')
for sp in SPLITS:
    mine = [x for x in setups.values() if split_of(x['since']) == sp]
    got = [x for x in mine if x['fill']]
    row = []
    for h in (1, 3, 6, 9, 11):
        waiting = sum(1 for x in mine if x['end'] > x['since'] + h * HOUR)
        filled = sum(1 for x in got if x['end'] <= x['since'] + h * HOUR)
        row.append(f'{h} h: {100 * waiting / len(mine):.0f}% wait, {100 * filled / len(got):.0f}% of the fills in')
    print(f'    {sp:10} ' + ' · '.join(row))
print('\n  setups seen at a whole hour at least this far from the entry, and how many of them filled later')
for thr in (1.0, 1.5):
    parts = []
    for sp in SPLITS:
        e = ever[sp].get(thr, [0, 0])
        parts.append(f'{sp} {e[1]} of {e[0]}')
    print(f'    {thr:.1f} stop distances and more: ' + ' · '.join(parts))
print('\n  the fills, by the largest distance seen at a whole hour before the fill')
order = ['filled within the first hour'] + [label for _, _, label in D_CLASSES]
for sp in SPLITS:
    print(f'    {sp}')
    for label in order:
        g = fill_by_far[sp].get(label, [])
        if g:
            print(f'      {label:30} {cl(g)}')

# ---------------- T2 ----------------
base = fills(live)
print('\nT2: a setup further than X stop distances from the last close is dropped (full replays)\n')
for sp in SPLITS:
    print(f"  live rule        {sp:10} {cl([t for t in base if t['split'] == sp])}")
for x in ('1.0', '1.5'):
    run = read(f'swing-far-{x}.jsonl')
    if run is None:
        continue
    dropped = sum(1 for t in run if t.get('outcome') == 'far')
    f_ = fills(run)
    for sp in SPLITS:
        print(f"  drop-far {x}     {sp:10} {cl([t for t in f_ if t['split'] == sp])}")
    res = {sp: against(f_, base, sp) for sp in SPLITS}
    for sp in SPLITS:
        print(f'    against live   {sp:10} {res[sp][0]}')
    passed = res['train'][1] > 0 and res['train'][2] < 0.05 and res['validation'][1] > 0
    print(f"    waiting orders cancelled as too far: {dropped} · {'PASSES' if passed else 'does not pass'}")

# ---------------- T3 ----------------
FIVE = 300_000


def median(v):
    v = sorted(v)
    n = len(v)
    return None if not n else (v[n // 2] if n % 2 else (v[n // 2 - 1] + v[n // 2]) / 2)


print('\nT3: the first 5-minute close, an hour or more after the first proposal, at which a waiting setup is'
      '\n    X stop distances or more from its entry (what a look every minute sees)\n')
for thr in (1.0, 1.5):
    tot = [0, 0, 0.0]
    for sp in SPLITS:
        reached, later, to_reach, saved = 0, [], [], []
        for s in setups.values():
            if split_of(s['since']) != sp or not s['risk'] > 0:
                continue
            ts = s['since'] + HOUR
            while ts < s['end']:
                px = close_at(s['symbol'], ts)
                if px is not None and s['dir'] * (px - s['entry']) / s['risk'] >= thr:
                    reached += 1
                    to_reach.append((ts - s['since']) / HOUR)
                    saved.append((s['end'] - ts) / HOUR)
                    if s['fill']:
                        later.append(s['fill'])
                    break
                ts += FIVE
        rs = ', '.join(f"{t['r']:+.2f}R" for t in later) or 'none'
        total = sum(t['r'] for t in later)
        tot = [tot[0] + reached, tot[1] + len(later), tot[2] + total]
        print(f"  X {thr:.1f}  {sp:10} setups that reach it {reached:4d} of {n_setups[sp]} · fill later {len(later)}"
              f" ({rs}; sum {total:+.2f}R) · median {median(to_reach):.1f} h after the first proposal,"
              f" {median(saved):.1f} h before the setup ends")
    print(f"  X {thr:.1f}  both       setups that reach it {tot[0]:4d} · fill later {tot[1]} · sum {tot[2]:+.2f}R")
