"""Addendum L of tools/research/plan.md: how often the small-account profiles fill, and what the slot rule does.

  python3 -I tools/replay/slot_rule.py <dir with intraday.jsonl and swing.jsonl>

The files are every order of the one-at-a-time replays (addendum I):
  ta_replay.js <history> --modes intraday --symbols EURUSD,GBPUSD,USDJPY,XAUUSD --quiet --out <dir>/intraday.jsonl
  ta_replay.js <history> --modes swing    --symbols EURUSD,GBPUSD,USDJPY,XAUUSD --quiet --out <dir>/swing.jsonl

Two slot rules:
  sim   only an open position holds a slot (what small_accounts.py, addendum I, simulated)
  live  a waiting order holds it too (what the bot does: its cap counts positions and waiting orders)

L1: fills a week, share of weekdays without a fill, longest gap, with no account behind it.
L2: the 94 one-year windows of addendum I again (daily stop of three budgets, out below 20% of the start).
"""
import collections, datetime, json, math, os, statistics as st, sys

SRC = sys.argv[1]
FILLED = ('tp', 'sl', 'be', 'trail', 'time')
FACTOR = {'full': 1.0, 'half': 0.5, 'quarter': 0.25}
TOLERANCE = 1.2
DAY = 86_400_000
FX3 = ('EURUSD', 'GBPUSD', 'USDJPY')
ALL4 = FX3 + ('XAUUSD',)
UTC = datetime.timezone.utc
utc = lambda y, m: int(datetime.datetime(y, m, 1, tzinfo=UTC).timestamp() * 1000)


def per_unit(sym, price):
    """dollars per 1.0 of price per 1 lot"""
    if sym == 'XAUUSD':
        return 100.0
    if sym.startswith('USD'):
        return 100_000.0 / price
    return 100_000.0


def load(mode):
    out = []
    for line in open(os.path.join(SRC, f'{mode}.jsonl')):
        t = json.loads(line)
        filled = t.get('outcome') in FILLED
        out.append(dict(mode=mode, sym=t['symbol'], sig=t['signalTs'], fill=t.get('fillTs') if filled else None,
                        end=t['exitTs'], filled=filled, r=t['r'] if filled else 0.0,
                        stop=t['risk'] * per_unit(t['symbol'], t['entry']), factor=FACTOR.get(t.get('size'), 1.0)))
    return out


ORDERS = {m: load(m) for m in ('intraday', 'swing')}


def size(o, B):
    """dollars at risk, or None when the bot would skip the trade (as GoldAutomateService.checkRiskBudget)"""
    lots = max(0.01, math.floor(B * o['factor'] / o['stop'] * 100 + 0.5) / 100)
    risk = o['stop'] * lots
    return None if risk > TOLERANCE * B else risk


def stream(modes, syms, live):
    xs = [o for m in modes for o in ORDERS[m] if o['sym'] in syms and (live or o['filled'])]
    return sorted(xs, key=lambda o: o['sig'] if live else o['fill'])


def run(orders, live, B, nmax, a=None, b=None, start=None):
    """the fills taken; with `start` an account: equity, daily stop of three budgets, out below 20% of the start"""
    eq = start or 0.0
    low = eq
    out = False
    slots = {}
    due = []
    day_pnl = collections.defaultdict(float)
    fills = []
    for o in orders:
        t = o['sig'] if live else o['fill']
        if a is not None and t < a:
            continue
        if b is not None and t >= b:
            break
        due.sort()
        while due and due[0][0] <= t:
            ex, pnl = due.pop(0)
            eq += pnl
            day_pnl[ex // DAY] += pnl
            low = min(low, eq)
            if start and eq < 0.2 * start:
                out = True
        for k in [k for k, until in slots.items() if until <= t]:
            del slots[k]
        key = (o['sym'], o['mode'])
        if out or (key not in slots and len(slots) >= nmax):
            continue
        if day_pnl[t // DAY] <= -3 * B:
            continue
        risk = size(o, B)
        if risk is None:
            continue
        slots[key] = o['end']
        if o['filled']:
            due.append((o['end'], o['r'] * risk))
            fills.append((o['fill'], o['mode']))
    for ex, pnl in sorted(due):
        eq += pnl
        low = min(low, eq)
        if start and eq < 0.2 * start:
            out = True
    return dict(fills=fills, ret=(eq / start - 1) if start else None, out=out)


def frequency(fills):
    if len(fills) < 2:
        return dict(per_week=0.0, no_fill=1.0, gap=0, by={})
    a, b = fills[0][0], fills[-1][0]
    days = {f[0] // DAY for f in fills}
    weekdays = [d for d in range(a // DAY, b // DAY + 1) if datetime.datetime.fromtimestamp(d * 86400, UTC).weekday() < 5]
    ordered = sorted(days)
    return dict(per_week=len(fills) / ((b - a) / (7 * DAY)), no_fill=sum(1 for d in weekdays if d not in days) / len(weekdays),
                gap=max((y - x for x, y in zip(ordered, ordered[1:])), default=0), by=collections.Counter(f[1] for f in fills))


WINDOWS = []
y, m = 2018, 3
while (y, m) <= (2025, 12):
    WINDOWS.append((utc(y, m), utc(y + 1, m)))
    m += 1
    if m == 13:
        y, m = y + 1, 1


def account(modes, syms, start, B, nmax, live):
    xs = stream(modes, syms, live)
    rs = [run(xs, live, B, nmax, a, b, start) for a, b in WINDOWS]
    ret = sorted(r['ret'] for r in rs)
    q = lambda p: ret[min(len(ret) - 1, max(0, int(round(p * (len(ret) - 1)))))]
    return dict(per_week=st.mean(len(r['fills']) for r in rs) / 52.18, doubled=sum(1 for v in ret if v >= 1.0) / len(ret),
                below=sum(1 for v in ret if v < 0) / len(ret), out=sum(1 for r in rs if r['out']) / len(rs),
                median=st.median(ret), p10=q(0.1), p90=q(0.9))


PROFILES = [
    # name, account, budget, slots, modes, instruments
    ('Port $50', 50, 1.5, 1, ('intraday',), FX3),
    ('Port $50 · high risk', 50, 5, 1, ('intraday', 'swing'), ALL4),
    ('Port $100', 100, 2, 2, ('intraday',), FX3),
    ('Port $100 · high risk', 100, 10, 1, ('intraday',), ALL4),
]

print('L1. How often a profile fills (2018-2026, no account behind it: every trade that fits is taken)')
print(f"{'profile':24} {'rule':5} {'fills/wk':>8} {'weekdays without a fill':>24} {'longest gap':>12}   fills by mode")
for name, _, B, n, modes, syms in PROFILES:
    for live in (False, True):
        f = frequency(run(stream(modes, syms, live), live, B, n)['fills'])
        print(f"{name:24} {'live' if live else 'sim':5} {f['per_week']:8.1f} {100 * f['no_fill']:23.0f}% {f['gap']:10d} d   {dict(f['by'])}")

print('\nL1. What changes the number of fills of "Port $50 · high risk" (live rule)')
for label, modes, n in (('as it is: intraday + swing, 1 slot', ('intraday', 'swing'), 1), ('intraday only, 1 slot', ('intraday',), 1),
                        ('intraday + swing, 2 slots', ('intraday', 'swing'), 2), ('intraday only, 2 slots', ('intraday',), 2)):
    f = frequency(run(stream(modes, ALL4, True), True, 5, n)['fills'])
    print(f"  {label:36} {f['per_week']:4.1f}/wk, {100 * f['no_fill']:3.0f}% of weekdays without a fill, longest gap {f['gap']} d   {dict(f['by'])}")

print('\nL1. The same for "Port $100 · high risk" (live rule)')
for label, modes, n in (('as it is: intraday, 1 slot', ('intraday',), 1), ('intraday, 2 slots', ('intraday',), 2),
                        ('intraday + swing, 2 slots', ('intraday', 'swing'), 2)):
    f = frequency(run(stream(modes, ALL4, True), True, 10, n)['fills'])
    print(f"  {label:36} {f['per_week']:4.1f}/wk, {100 * f['no_fill']:3.0f}% of weekdays without a fill, longest gap {f['gap']} d   {dict(f['by'])}")

print('\nL1. No budget in the way (a large account): intraday + swing, four instruments, live rule')
for n in (1, 4):
    f = frequency(run(stream(('intraday', 'swing'), ALL4, True), True, 1e9, n)['fills'])
    print(f"  {n} slot{'s' if n > 1 else ' '}                              {f['per_week']:4.1f}/wk, {100 * f['no_fill']:3.0f}% of weekdays without a fill, longest gap {f['gap']} d   {dict(f['by'])}")

print('\nL2. The 94 one-year windows under each slot rule')
print(f"{'profile':24} {'modes':16} {'slots':>5} {'rule':5} {'fills/wk':>8} {'doubled':>8} {'below start':>12} {'out':>5} {'median':>8} {'middle 80%':>16}")


def row(name, start, B, n, modes, syms, live):
    r = account(modes, syms, start, B, n, live)
    print(f"{name:24} {'+'.join(modes):16} {n:5d} {'live' if live else 'sim':5} {r['per_week']:8.1f} {100 * r['doubled']:7.0f}% {100 * r['below']:11.0f}%"
          f" {100 * r['out']:4.0f}% {100 * r['median']:+7.0f}% {100 * r['p10']:+7.0f}% to {100 * r['p90']:+.0f}%")
    return r


for name, start, B, n, modes, syms in PROFILES:
    row(name, start, B, n, modes, syms, False)
    row(name, start, B, n, modes, syms, True)

print('\nL2. The modes of the high-risk profiles under the live rule (the registered choice), and two slots (reported)')
for name, start, B in (('Port $50 · high risk', 50, 5), ('Port $100 · high risk', 100, 10)):
    cand = {modes: row(name, start, B, 1, modes, ALL4, True) for modes in (('intraday',), ('intraday', 'swing'))}
    a, b = cand[('intraday',)], cand[('intraday', 'swing')]
    if abs(a['doubled'] - b['doubled']) <= 0.02:
        pick = ('intraday',) if a['per_week'] >= b['per_week'] else ('intraday', 'swing')
        why = 'doubled within 2 points of each other, more fills a week'
    else:
        pick = ('intraday',) if a['doubled'] > b['doubled'] else ('intraday', 'swing')
        why = 'larger share of doubled windows'
    print(f"  -> {name}: {' + '.join(pick)} ({why})")
    for modes in (('intraday',), ('intraday', 'swing')):
        row(name + ' (2 slots)', start, B, 2, modes, ALL4, True)
