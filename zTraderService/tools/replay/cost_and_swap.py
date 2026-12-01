"""Addendum F of tools/research/plan.md (F1 cost filter, F2 swap on swing) on the saved replay orders.

  python3 -I tools/replay/cost_and_swap.py <dir of ta_replay --out files> <out.json>

Train 2018-2022, validation 2023-2024; fills from 2025 on are not read.
"""
import gzip, json, math, sys, os, datetime, statistics as st
from zoneinfo import ZoneInfo

F0, OUT = sys.argv[1:3]
SPREAD = dict(EURUSD=0.00002, GBPUSD=0.00003, USDJPY=0.003, XAUUSD=0.15, AUDUSD=0.00003, NZDUSD=0.00005,
              USDCAD=0.00004, USDCHF=0.00004, EURGBP=0.00004, EURJPY=0.006, GBPJPY=0.01)
PIP = dict(EURUSD=1e-4, GBPUSD=1e-4, USDJPY=1e-2, XAUUSD=0.1, AUDUSD=1e-4, NZDUSD=1e-4, USDCAD=1e-4, USDCHF=1e-4,
           EURGBP=1e-4, EURJPY=1e-2, GBPJPY=1e-2)
COMMISSION = 0.00006
T_VAL, T_TEST = 1672531200000, 1735689600000
NY = ZoneInfo('America/New_York')
FILLED = ('tp', 'sl', 'be', 'trail')


def read(name):
    out = []
    with gzip.open(os.path.join(F0, f'{name}.jsonl.gz'), 'rt') as f:
        for line in f:
            t = json.loads(line)
            if t.get('outcome') in FILLED and t['fillTs'] < T_TEST and t['mode'] in ('scalp', 'intraday', 'swing'):
                t['cost_r'] = (SPREAD[t['symbol']] + COMMISSION * t['entry']) / t['risk']
                t['gross'] = t['r'] + t['cost_r']
                t['split'] = 'train' if t['fillTs'] < T_VAL else 'validation'
                t['day'] = t['fillTs'] // 86_400_000
                out.append(t)
    return out


def cl(rows, key):
    n = len(rows)
    if not n:
        return dict(n=0, mean=float('nan'), t=float('nan'), var=float('nan'))
    by = {}
    s = 0.0
    for t in rows:
        s += t[key]
        d = by.setdefault(t['day'], [0.0, 0])
        d[0] += t[key]
        d[1] += 1
    mean = s / n
    ss0 = sum(v[0] ** 2 for v in by.values())
    var = sum((v[0] - v[1] * mean) ** 2 for v in by.values()) / n ** 2
    return dict(n=n, mean=mean, t=s / math.sqrt(ss0) if ss0 > 0 else 0.0, var=var)


def diff(a, b, key):
    A, B = cl(a, key), cl(b, key)
    se = math.sqrt(A['var'] + B['var']) if A['n'] > 1 and B['n'] > 1 else float('nan')
    d = A['mean'] - B['mean']
    return dict(d=d, t=d / se if se and se > 0 else float('nan'))


p1 = lambda t: 0.5 * math.erfc(t / math.sqrt(2))
traded = read('traded_si') + read('traded_sp')
untuned = read('clones')
res = {'f1': {}, 'f2': {}}

# ---------------- F1
print('F1 cost filter: split at the training median of cost_R on the traded pairs')
for mode in ('scalp', 'intraday', 'swing'):
    thr = st.median(t['cost_r'] for t in traded if t['mode'] == mode and t['split'] == 'train')
    print(f"\n{mode}: median cost_R {thr:.4f}")
    for group, trades in (('traded', traded), ('untuned', untuned)):
        for sp in ('train', 'validation'):
            rows = [t for t in trades if t['mode'] == mode and t['split'] == sp]
            lo = [t for t in rows if t['cost_r'] <= thr]
            hi = [t for t in rows if t['cost_r'] > thr]
            L, H = cl(lo, 'r'), cl(hi, 'r')
            Lg, Hg = cl(lo, 'gross'), cl(hi, 'gross')
            d = diff(lo, hi, 'r')
            dg = diff(lo, hi, 'gross')
            res['f1'][f'{mode}|{group}|{sp}'] = dict(threshold=thr, low=L, high=H, low_gross=Lg, high_gross=Hg, net_diff=d, gross_diff=dg)
            print(f"  {group:8} {sp:10} low-cost n {L['n']:4d} net {L['mean']:+.3f}R (t {L['t']:+.1f}, p {p1(L['t']):.3f}) gross {Lg['mean']:+.3f}R"
                  f" | high-cost n {H['n']:4d} net {H['mean']:+.3f}R gross {Hg['mean']:+.3f}R"
                  f" | net diff {d['d']:+.3f} t {d['t']:+.1f} p {p1(d['t']):.3f} | gross diff {dg['d']:+.3f} t {dg['t']:+.1f}")

# ---------------- F2
def rollovers(a, b):
    """17:00 New York rollovers in (a, b], Wednesday counted three times (FX and metals convention)"""
    n = 0
    d = datetime.datetime.fromtimestamp(a / 1000, NY).replace(hour=17, minute=0, second=0, microsecond=0)
    if d.timestamp() * 1000 <= a:
        d += datetime.timedelta(days=1)
    while d.timestamp() * 1000 <= b:
        wd = d.weekday()  # Mon 0 .. Sun 6
        if wd < 5:
            n += 3 if wd == 2 else 1
        d += datetime.timedelta(days=1)
        d = d.replace(hour=17)
    return n

# what the account pays (-) or earns (+) per night, in pips per lot, from the trade ledger (Aug-Nov 2026)
SWAP_PIPS = {('USDJPY', 1): 0.84, ('GBPUSD', 1): -0.39, ('GBPUSD', -1): -0.42}
print('\nF2 swing: nights held and swap per trade')
for group, trades in (('traded', traded), ('untuned', untuned)):
    rows = [t for t in trades if t['mode'] == 'swing']
    for t in rows:
        t['nights'] = rollovers(t['fillTs'], t['exitTs'])
    for sym in sorted({t['symbol'] for t in rows}):
        for side in (1, -1):
            x = [t for t in rows if t['symbol'] == sym and t['dir'] == side]
            if not x:
                continue
            nights = st.mean(t['nights'] for t in x)
            stop_pips = st.median(t['risk'] / PIP[sym] for t in x)
            sw = SWAP_PIPS.get((sym, side))
            swap_r = st.mean(sw * t['nights'] / (t['risk'] / PIP[sym]) for t in x) if sw is not None else None
            tr = cl([t for t in x if t['split'] == 'train'], 'r')
            va = cl([t for t in x if t['split'] == 'validation'], 'r')
            res['f2'][f'{group}|{sym}|{side}'] = dict(n=len(x), nights=nights, stop_pips=stop_pips, swap_pips_per_night=sw, swap_r=swap_r, train=tr, validation=va)
            print(f"  {group:8} {sym} {'BUY ' if side > 0 else 'SELL'} n {len(x):4d} nights/trade {nights:4.1f} median stop {stop_pips:5.1f} pips"
                  f" | R without swap train {tr['mean']:+.3f} (n {tr['n']}) validation {va['mean']:+.3f} (n {va['n']})"
                  + (f" | swap {sw:+.2f} pip/night = {swap_r:+.3f}R per trade" if sw is not None else ' | swap rate of this side not in the ledger'))
json.dump(res, open(OUT, 'w'), indent=1)
