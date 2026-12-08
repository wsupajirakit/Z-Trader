"""Addendum I of tools/research/plan.md: what a $50 and a $100 account do with the current rules, policy by policy.

  python3 -I tools/replay/small_accounts.py <dir with intraday/scalp/swing/swing-near .jsonl from ta_replay --out> <out.json>

An account is opened on the first day of a month and run for 12 months, for every start month.
Sizing as the bot did it until 8 Dec 2026: lots = max(0.01, round(B x size factor / (stop x value per
lot), 2)); the trade is skipped when its risk at those lots exceeds 1.2 B. B is fixed in dollars for the
window. (Since then the lot steps down when rounding up alone breaks the budget, and an account is
replayed with its limits inside the replay: ta_replay.js --accounts, addendum N.)
"""
import json, math, os, sys, datetime, statistics as st

SRC, OUT = sys.argv[1:3]
FILLED = ('tp', 'sl', 'be', 'trail', 'time')
FACTOR = {'full': 1.0, 'half': 0.5, 'quarter': 0.25}
PIP = dict(EURUSD=1e-4, GBPUSD=1e-4, USDJPY=1e-2, XAUUSD=0.1)
TOLERANCE = 1.2
DAY = 86_400_000
utc = lambda y, m: int(datetime.datetime(y, m, 1, tzinfo=datetime.timezone.utc).timestamp() * 1000)


def per_unit(sym, price):
    """dollars per 1.0 of price per 1 lot"""
    if sym == 'XAUUSD':
        return 100.0
    if sym.startswith('USD'):
        return 100_000.0 / price
    return 100_000.0


def js_round2(x):
    return math.floor(x * 100 + 0.5) / 100


def load(name, label):
    out = []
    path = os.path.join(SRC, f'{name}.jsonl')
    for line in open(path):
        t = json.loads(line)
        if t.get('outcome') not in FILLED:
            continue
        out.append(dict(mode=label, sym=t['symbol'], fill=t['fillTs'], exit=t['exitTs'], r=t['r'],
                        stop_usd_lot=t['risk'] * per_unit(t['symbol'], t['entry']),
                        stop_pips=t['risk'] / PIP[t['symbol']], factor=FACTOR.get(t.get('size'), 1.0)))
    return out


TR = {'intraday': load('intraday', 'intraday'), 'scalp': load('scalp', 'scalp'),
      'swing': load('swing', 'swing'), 'swing-near': load('swing-near', 'swing-near')}

MODES = {
    'intraday': ['intraday'],
    'intraday+scalp': ['intraday', 'scalp'],
    'intraday+swing': ['intraday', 'swing'],
    'intraday+swing 0.5:2': ['intraday', 'swing-near'],
}
BUDGETS = {50: [1.5, 2.5, 5, 10, 20], 100: [2, 5, 10, 20, 40]}
NS = [1, 2]

# windows: (start, end, split)
WINDOWS = []
y, m = 2018, 3
while (y, m) <= (2025, 12):
    ey, em = (y + 1, m)
    a, b = utc(y, m), utc(ey, em)
    if b <= utc(2023, 1):
        split = 'train'
    elif (2023, 1) <= (y, m) <= (2024, 1):
        split = 'validation'
    elif y == 2025:
        split = '2025'
    else:
        split = 'other'
    WINDOWS.append((a, b, split))
    m += 1
    if m == 13:
        y, m = y + 1, 1


def size_trade(t, B):
    """lots and dollars at risk, or None when the bot would skip it"""
    lots = max(0.01, js_round2(B * t['factor'] / t['stop_usd_lot']))
    risk = t['stop_usd_lot'] * lots
    if risk > TOLERANCE * B:
        return None
    return lots, risk


def run(trades, start_eq, B, n_max, a, b):
    eq = start_eq
    low = eq
    out = False
    open_pos = []  # (exit, pnl)
    day_pnl = {}
    taken = 0
    risk_sum = 0.0

    def settle(until):
        nonlocal eq, low, out
        open_pos.sort()
        while open_pos and open_pos[0][0] <= until:
            ex, pnl = open_pos.pop(0)
            eq += pnl
            day_pnl[ex // DAY] = day_pnl.get(ex // DAY, 0.0) + pnl
            low = min(low, eq)
            if eq < 0.2 * start_eq:
                out = True

    for t in trades:
        if t['fill'] < a:
            continue
        if t['fill'] >= b:
            break
        settle(t['fill'])
        if out or len(open_pos) >= n_max:
            continue
        if day_pnl.get(t['fill'] // DAY, 0.0) <= -3 * B:
            continue
        s = size_trade(t, B)
        if not s:
            continue
        lots, risk = s
        open_pos.append((t['exit'], t['r'] * risk))
        taken += 1
        risk_sum += risk
    settle(float('inf'))
    return dict(ret=eq / start_eq - 1, low=low / start_eq - 1, out=out, taken=taken, risk=(risk_sum / taken if taken else 0.0))


def share(x, f):
    return sum(1 for v in x if f(v)) / len(x) if x else float('nan')


def pct(x, q):
    s = sorted(x)
    return s[min(len(s) - 1, max(0, int(round(q * (len(s) - 1)))))] if s else float('nan')


res = {'feasibility': [], 'policies': [], 'chosen': {}}

# ---------- what one trade costs at 0.01 lot
print('What a trade risks at 0.01 lot (2018-2026 replay)')
for mode in ('scalp', 'intraday', 'swing', 'swing-near'):
    for sym in ('EURUSD', 'GBPUSD', 'USDJPY', 'XAUUSD'):
        x = [t for t in TR[mode] if t['sym'] == sym]
        if not x:
            continue
        usd = sorted(t['stop_usd_lot'] * 0.01 for t in x)
        row = dict(mode=mode, sym=sym, n=len(x), stop_pips_median=st.median(t['stop_pips'] for t in x),
                   usd_median=usd[len(usd) // 2], usd_p90=usd[int(len(usd) * 0.9)])
        res['feasibility'].append(row)
        print(f"  {mode:11} {sym} n {row['n']:4d} stop median {row['stop_pips_median']:6.1f} pips = ${row['usd_median']:6.2f}"
              f" (90% under ${row['usd_p90']:6.2f}) | of $50: {100*row['usd_median']/50:4.1f}% | of $100: {100*row['usd_median']/100:4.1f}%")

# ---------- the grid
for eq0 in (50, 100):
    rows = []
    for mname, modes in MODES.items():
        trades = sorted((t for m in modes for t in TR[m]), key=lambda t: t['fill'])
        for B in BUDGETS[eq0]:
            for n in NS:
                by = {'train': [], 'validation': [], '2025': [], 'other': [], 'all': []}
                for a, b, split in WINDOWS:
                    one = run(trades, eq0, B, n, a, b)
                    by[split].append(one)
                    by['all'].append(one)
                row = dict(account=eq0, modes=mname, budget=B, budget_pct=100 * B / eq0, n=n)
                for split, rs in by.items():
                    if split == 'other' or not rs:
                        continue
                    ret = [r['ret'] for r in rs]
                    row[split] = dict(
                        windows=len(rs), per_week=st.mean(r['taken'] for r in rs) / 52.18,
                        risk_pct=100 * st.mean(r['risk'] for r in rs) / eq0,
                        doubled=share(ret, lambda v: v >= 1.0), up50=share(ret, lambda v: v >= 0.5),
                        below=share(ret, lambda v: v < 0), half=share(ret, lambda v: v <= -0.5),
                        out=share(rs, lambda r: r['out']), worst30=share(rs, lambda r: r['low'] <= -0.3),
                        median=st.median(ret), mean=st.mean(ret), p10=pct(ret, 0.1), p90=pct(ret, 0.9))
                rows.append(row)
    res['policies'].extend(rows)
    print(f"\n===== account ${eq0}: 12-month windows, training years (47 windows) =====")
    print(f"{'modes':22} {'budget':>10} {'N':>2} {'tr/wk':>6} {'risk%':>6} | {'x2':>4} {'+50%':>5} {'<0':>4} {'-50%':>5} {'out':>4} | {'median':>7} {'mean':>7} {'p10':>6} {'p90':>6} | x2-out")
    for r in rows:
        t = r['train']
        print(f"{r['modes']:22} ${r['budget']:>4} ({r['budget_pct']:2.0f}%) {r['n']:>2} {t['per_week']:6.1f} {t['risk_pct']:6.1f} |"
              f" {100*t['doubled']:3.0f}% {100*t['up50']:4.0f}% {100*t['below']:3.0f}% {100*t['half']:4.0f}% {100*t['out']:3.0f}% |"
              f" {100*t['median']:+6.0f}% {100*t['mean']:+6.0f}% {100*t['p10']:+5.0f}% {100*t['p90']:+5.0f}% | {100*(t['doubled']-t['out']):+4.0f}")
    ok = [r for r in rows if r['train']['per_week'] >= 1 and r['budget_pct'] <= 20]
    best = max(ok, key=lambda r: (round(r['train']['doubled'] - r['train']['out'], 6), r['train']['median']))
    res['chosen'][str(eq0)] = best
    print(f"\n  chosen by the registered rule: {best['modes']}, budget ${best['budget']} ({best['budget_pct']:.0f}% of the start), N {best['n']}")
    risky = [r for r in rows if 5 <= r['budget_pct'] <= 20]
    high = max(risky, key=lambda r: (round(r['all']['doubled'], 6), -r['all']['out']))
    res.setdefault('high', {})[str(eq0)] = high
    for label, pick in (('registered choice', best), ('high risk (largest share doubled over all windows, budgets 5-20%)', high)):
        t = pick['all']
        print(f"  {label}: {pick['modes']}, budget ${pick['budget']} ({pick['budget_pct']:.0f}%), N {pick['n']} | ALL {t['windows']} windows: {t['per_week']:.1f} trades/wk,"
              f" risk {t['risk_pct']:.1f}% | doubled {100*t['doubled']:.0f}% · +50% {100*t['up50']:.0f}% · below start {100*t['below']:.0f}% · -50% {100*t['half']:.0f}% · out {100*t['out']:.0f}%"
              f" | median {100*t['median']:+.0f}% p10 {100*t['p10']:+.0f}% p90 {100*t['p90']:+.0f}% mean {100*t['mean']:+.0f}%")
    for split in ('train', 'validation', '2025'):
        t = best[split]
        print(f"    {split:10} windows {t['windows']:2d} | {t['per_week']:.1f} trades/wk, risk {t['risk_pct']:.1f}% a trade | doubled {100*t['doubled']:.0f}% · +50% {100*t['up50']:.0f}% ·"
              f" below start {100*t['below']:.0f}% · -50% {100*t['half']:.0f}% · out {100*t['out']:.0f}% | median {100*t['median']:+.0f}% mean {100*t['mean']:+.0f}%")
json.dump(res, open(OUT, 'w'), indent=1)
