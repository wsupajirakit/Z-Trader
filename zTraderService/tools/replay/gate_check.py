"""Addendum E2 of tools/research/plan.md: the confidence gate on the bot's own replayed entries
(train 2018-22, validation 2023-24). Reads traded_si.jsonl.gz and clones.jsonl.gz (ta_replay.js --out).

  python3 -I tools/replay/gate_check.py . <dir of ta_replay --out files> <out.json> [symmetric]

E2a: intraday #2 by TA confidence. E2b: companion-alignment proxy from broker bars (no US10Y, no VIX),
live weights and live rounding (JS Math.round on score x 2). Fills from 2025 on are not read.
"""
import gzip, json, math, sys, os, datetime
from zoneinfo import ZoneInfo

SVC, F0, OUT = sys.argv[1:4]
HIST = os.path.join(SVC, 'data/research-history')
T_VAL = datetime.datetime(2023, 1, 1, tzinfo=datetime.timezone.utc).timestamp() * 1000
T_TEST = datetime.datetime(2025, 1, 1, tzinfo=datetime.timezone.utc).timestamp() * 1000
NY = ZoneInfo('America/New_York')
TF_MS = {'15m': 900_000, '1h': 3_600_000}

# fast weights of the live profiles, companions that the mode fetches AND that exist in broker data
COMP = {
    ('EURUSD', 'scalp'): {'dxy': -1, 'gbpusd': 0.75},
    ('EURUSD', 'intraday'): {'dxy': -1, 'spy': 0.5, 'gbpusd': 0.75, 'usdchf': -0.75},
    ('GBPUSD', 'scalp'): {'dxy': -1, 'eurusd': 0.75},
    ('GBPUSD', 'intraday'): {'dxy': -1, 'spy': 0.5, 'eurusd': 0.75, 'usdchf': -0.5},
    ('USDJPY', 'scalp'): {'dxy': 0.75, 'nikkei': 0.5},
    ('USDJPY', 'intraday'): {'dxy': 0.75, 'spy': 0.5, 'nikkei': 0.5, 'wti': 0.25},
    ('XAUUSD', 'intraday'): {'dxy': -1, 'usdjpy': -0.5, 'spy': -0.5},
}
LEFT_OUT = {'EURUSD': 'US10Y -0.5 (scalp, intraday), VIX -0.5 (intraday)', 'GBPUSD': 'US10Y -0.5, VIX -0.75 (intraday)',
            'USDJPY': 'US10Y +1 (scalp, intraday), VIX -0.75 (intraday)', 'XAUUSD': 'US10Y -0.75, VIX +0.5'}
UNTUNED_DXY = {'AUDUSD': -1, 'NZDUSD': -1, 'USDCAD': 1, 'USDCHF': 1}
SRC = {'gbpusd': 'GBPUSD', 'eurusd': 'EURUSD', 'usdchf': 'USDCHF', 'usdjpy': 'USDJPY', 'spy': 'US500', 'nikkei': 'JP225', 'wti': 'XTIUSD'}


def load_m5(sym):
    with gzip.open(os.path.join(HIST, f'{sym}_M5.json.gz'), 'rt') as f:
        return [(r[0], r[4]) for r in json.load(f)]  # (ts, close)


_off = {}
def ny_minute(ts):
    day = ts // 86_400_000
    if day not in _off:
        _off[day] = datetime.datetime.fromtimestamp(day * 86400 + 43200, NY).utcoffset().total_seconds() * 1000
    return int(((ts + _off[day]) % 86_400_000) // 60_000)


def session_ok(name, ts):
    if name == 'spy':  # New York cash hours
        m = ny_minute(ts)
        return 570 <= m < 960
    if name == 'nikkei':  # Tokyo cash hours 09:00-15:00 JST = 00:00-06:00 UTC
        return (ts % 86_400_000) < 6 * 3_600_000
    return True


def buckets(rows, tf, name=None):
    """closed bars of timeframe tf: list of (bar_end_ts, close), from 5m closes"""
    out = []
    cur = None
    for ts, c in rows:
        if name and not session_ok(name, ts):
            continue
        b = ts - ts % tf
        if cur is None or b != cur[0]:
            if cur:
                out.append((cur[0] + tf, cur[1]))
            cur = [b, c]
        else:
            cur[1] = c
    if cur:
        out.append((cur[0] + tf, cur[1]))
    return out


def trend_series(bars):
    """(bar_end_ts list, trend sign list) with trend = (close > EMA20) + (EMA20 > EMA50) as -2..2 -> sign"""
    ends, sig = [], []
    e20 = e50 = None
    k20, k50 = 2 / 21, 2 / 51
    for i, (end, c) in enumerate(bars):
        e20 = c if e20 is None else e20 + k20 * (c - e20)
        e50 = c if e50 is None else e50 + k50 * (c - e50)
        t = (1 if c > e20 else -1) + (1 if e20 > e50 else -1)
        ends.append(end)
        sig.append(0 if i < 60 else (t > 0) - (t < 0))
    return ends, sig


def dxy_m5(m5):
    """synthetic DXY on EURUSD's 5m grid, components forward-filled (ICE weights without USDSEK)"""
    w = {'EURUSD': -0.576, 'USDJPY': 0.136, 'GBPUSD': -0.119, 'USDCAD': 0.091, 'USDCHF': 0.036}
    idx = {s: 0 for s in w}
    last = {s: None for s in w}
    out = []
    for ts, _ in m5['EURUSD']:
        ok = True
        for s in w:
            rows = m5[s]
            i = idx[s]
            while i < len(rows) and rows[i][0] <= ts:
                last[s] = rows[i][1]
                i += 1
            idx[s] = i
            if last[s] is None:
                ok = False
        if ok:
            out.append((ts, math.exp(sum(w[s] * math.log(last[s]) for s in w))))
    return out


# The numbers of addendum E used the rounding the bot had on that day (JS Math.round: halves go up,
# so +0.75 -> +1 but -0.75 -> -0.5). Pass "symmetric" as a fourth argument for the rounding since
# the fix of 1 Dec 2026 (halves away from zero, roundCompanionScore in gold-ta.service.ts).
SYMMETRIC = len(sys.argv) > 4 and sys.argv[4] == 'symmetric'


def js_round_half(score):
    if SYMMETRIC:
        steps = math.floor(abs(score) * 2 + 0.5)
        return max(-3.0, min(3.0, math.copysign(steps, score) / 2 if steps else 0.0))
    return max(-3.0, min(3.0, math.floor(score * 2 + 0.5) / 2))


def last_closed(ends, sig, t):
    lo, hi = 0, len(ends)
    while lo < hi:
        mid = (lo + hi) // 2
        if ends[mid] <= t:
            lo = mid + 1
        else:
            hi = mid
    return sig[lo - 1] if lo else None


def read_trades(name):
    out = []
    with gzip.open(os.path.join(F0, f'{name}.jsonl.gz'), 'rt') as f:
        for line in f:
            t = json.loads(line)
            if t.get('outcome') not in ('tp', 'sl', 'be', 'trail') or t['fillTs'] >= T_TEST:
                continue
            if t['mode'] in ('scalp', 'intraday'):
                out.append(t)
    return out


def cl_mean(rows):
    """mean, day-clustered t against 0, and the clustered variance of the mean"""
    n = len(rows)
    if n == 0:
        return dict(n=0, mean=float('nan'), t=float('nan'), var=float('nan'), win=float('nan'))
    by = {}
    s = 0.0
    for day, r in rows:
        s += r
        by.setdefault(day, [0.0, 0])
        by[day][0] += r
        by[day][1] += 1
    mean = s / n
    ss0 = sum(v[0] ** 2 for v in by.values())
    var = sum((v[0] - v[1] * mean) ** 2 for v in by.values()) / n ** 2
    return dict(n=n, mean=mean, t=(s / math.sqrt(ss0) if ss0 > 0 else 0.0), var=var, win=sum(1 for _, r in rows if r > 0) / n)


def diff(a, b):
    A, B = cl_mean(a), cl_mean(b)
    if A['n'] < 2 or B['n'] < 2:
        return dict(d=float('nan'), t=float('nan'))
    se = math.sqrt(A['var'] + B['var'])
    return dict(d=A['mean'] - B['mean'], t=(A['mean'] - B['mean']) / se if se > 0 else 0.0)


p1 = lambda t: 0.5 * math.erfc(t / math.sqrt(2))
split_of = lambda ts: 'train' if ts < T_VAL else 'validation'

need = {'EURUSD', 'USDJPY', 'GBPUSD', 'USDCAD', 'USDCHF', 'US500', 'JP225', 'XTIUSD'}
m5 = {s: load_m5(s) for s in sorted(need)}
m5['DXY'] = dxy_m5(m5)
trend = {}
for tf_name, tf in TF_MS.items():
    trend[('dxy', tf_name)] = trend_series(buckets(m5['DXY'], tf))
    for name, src in SRC.items():
        trend[(name, tf_name)] = trend_series(buckets(m5[src], tf, name if name in ('spy', 'nikkei') else None))

res = {'left_out': LEFT_OUT, 'e2a': {}, 'e2b': {}, 'score_hist': {}}
traded = read_trades('traded_si')
untuned = read_trades('clones')

# ---- E2a: intraday by TA confidence
for group, trades in (('traded', traded), ('untuned', untuned)):
    for sp in ('train', 'validation'):
        rows = [t for t in trades if t['mode'] == 'intraday' and split_of(t['fillTs']) == sp]
        cell = {}
        for c in (6, 7, 8):
            cell[f'conf{c}'] = cl_mean([(t['fillTs'] // 86_400_000, t['r']) for t in rows if t['confidence'] == c])
        hi = [(t['fillTs'] // 86_400_000, t['r']) for t in rows if t['confidence'] >= 7]
        lo = [(t['fillTs'] // 86_400_000, t['r']) for t in rows if t['confidence'] == 6]
        cell['conf>=7'] = cl_mean(hi)
        cell['hi_minus_lo'] = diff(hi, lo)
        res['e2a'][f'{group}|{sp}'] = cell

# ---- E2b: companion proxy
def aligned_of(t, weights, tf_name):
    score = 0.0
    for name, w in weights.items():
        ends, sig = trend[(name, tf_name)]
        s = last_closed(ends, sig, t['signalTs'])
        if s is None:
            continue
        score += w * s
    return js_round_half(score) * t['dir']

for mode, tf_name in (('scalp', '15m'), ('intraday', '1h')):
    for group, trades in (('traded', traded), ('untuned', untuned)):
        for sp in ('train', 'validation'):
            b = {'boost': [], 'neutral': [], 'against': [], 'rest': [], 'live7': [], 'cancelled': [], 'all': []}
            hist = {}
            for t in trades:
                if t['mode'] != mode or split_of(t['fillTs']) != sp:
                    continue
                if group == 'traded':
                    w = COMP.get((t['symbol'], mode))
                else:
                    w = {'dxy': UNTUNED_DXY[t['symbol']]} if t['symbol'] in UNTUNED_DXY else None
                if not w:
                    continue
                a = aligned_of(t, w, tf_name)
                hist[a] = hist.get(a, 0) + 1
                row = (t['fillTs'] // 86_400_000, t['r'])
                b['all'].append(row)
                k = 'boost' if a >= 1 else 'against' if a <= -1 else 'neutral'
                b[k].append(row)
                if k != 'boost':
                    b['rest'].append(row)
                if a <= -2:
                    b['cancelled'].append(row)
                else:
                    conf = t['confidence'] + (1 if a >= 1 else -1 if a <= -1 else 0)
                    if conf >= 7:
                        b['live7'].append(row)
            cell = {k: cl_mean(v) for k, v in b.items()}
            cell['boost_minus_rest'] = diff(b['boost'], b['rest'])
            res['e2b'][f'{mode}|{group}|{sp}'] = cell
            res['score_hist'][f'{mode}|{group}|{sp}'] = {str(k): v for k, v in sorted(hist.items())}

json.dump(res, open(OUT, 'w'), indent=1)

f = lambda c: f"n {c['n']:5d} win {100*c['win']:3.0f}% mean {c['mean']:+.3f}R t {c['t']:+.1f}" if c['n'] else 'n     0'
print('E2a intraday #2 by TA confidence')
for k, cell in res['e2a'].items():
    print(f"  {k:20}", ' | '.join(f"{c}: {f(cell[c])}" for c in ('conf6', 'conf7', 'conf8')))
    print(f"  {'':20} conf>=7: {f(cell['conf>=7'])} | hi-lo d {cell['hi_minus_lo']['d']:+.3f} t {cell['hi_minus_lo']['t']:+.1f} p {p1(cell['hi_minus_lo']['t']):.3f}")
print('\nE2b companion proxy (boost = aligned >= +1)')
for k, cell in res['e2b'].items():
    print(f"  {k:28} all {f(cell['all'])}")
    for b in ('boost', 'neutral', 'against', 'cancelled', 'live7'):
        print(f"  {'':28} {b:9} {f(cell[b])}")
    d = cell['boost_minus_rest']
    print(f"  {'':28} boost-rest d {d['d']:+.3f} t {d['t']:+.1f} p {p1(d['t']):.3f} | live7 one-sided p {p1(cell['live7']['t']) if cell['live7']['n'] else float('nan'):.3f}")
    print(f"  {'':28} aligned score counts {res['score_hist'][k]}")
