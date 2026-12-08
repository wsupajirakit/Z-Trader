"""Addendum N1 of tools/research/plan.md: the trades the lot rounding refused, and what they did.

  python3 -I tools/replay/lot_step.py <intraday.jsonl> <swing.jsonl>

Until 8 Dec 2026 the bot rounded the lot to the nearest step and then refused the trade when the
rounded lot risked more than 1.2 x the budget, also when one step less fitted ($5 on a 31-pip
EURUSD stop: 0.016 lot -> 0.02 = $6.20, refused; 0.01 lot = $3.10). Since then the lot steps down
(src/gold/domain/lot-size.ts). This lists the trades that brings back at the budgets of the built-in
profiles, from the standard replays (one instrument at a time, no account):

  ta_replay.js <history> --modes intraday --symbols EURUSD,GBPUSD,USDJPY,XAUUSD --quiet --out intraday.jsonl
  ta_replay.js <history> --modes swing --symbols EURUSD,GBPUSD,USDJPY --cancel-stale swing,position --max-wait swing=720 --quiet --out swing.jsonl

Train 2018-2022, validation 2023-2024, by fill time; 2025-2026 is not read. t is day-clustered.
Registered condition: the fix stays unless these trades, the four budgets pooled, lose with
t <= -2.0 in training or in validation.
"""
import json, math, sys

FILLED = ('tp', 'sl', 'be', 'trail', 'time')
FACTOR = {'full': 1.0, 'half': 0.5, 'quarter': 0.25}
TOLERANCE = 1.2
BUDGETS = (1.5, 2, 5, 10)
T_VAL, T_TEST = 1672531200000, 1735689600000
DAY = 86_400_000


def per_unit(sym, price):
    """dollars per 1.0 of price per 1 lot"""
    if sym == 'XAUUSD':
        return 100.0
    if sym.startswith('USD'):
        return 100_000.0 / price
    return 100_000.0


def load(path):
    out = []
    for line in open(path):
        t = json.loads(line)
        if t.get('outcome') not in FILLED or t['fillTs'] >= T_TEST:
            continue
        out.append(dict(mode=t['mode'], sym=t['symbol'], day=t['fillTs'] // DAY, r=t['r'], split='train' if t['fillTs'] < T_VAL else 'validation',
                        stop=t['risk'] * per_unit(t['symbol'], t['entry']), factor=FACTOR.get(t.get('size'), 1.0)))
    return out


def lots(o, B, step_down):
    n = max(0.01, math.floor(B * o['factor'] / o['stop'] * 100 + 0.5) / 100)
    while step_down and n > 0.01 and o['stop'] * n > TOLERANCE * B:
        n = round(n - 0.01, 2)
    return n


def taken(o, B, step_down):
    return o['stop'] * lots(o, B, step_down) <= TOLERANCE * B


def cl(xs):
    n = len(xs)
    s = sum(o['r'] for o in xs)
    by = {}
    for o in xs:
        by[o['day']] = by.get(o['day'], 0.0) + o['r']
    ss = math.sqrt(sum(v * v for v in by.values()))
    return dict(n=n, sum=s, mean=s / n if n else float('nan'), t=s / ss if ss else float('nan'))


def show(label, c):
    return f"{label:34} n {c['n']:5d}  total {c['sum']:+7.1f}R  mean {c['mean']:+.3f}R  t {c['t']:+5.1f}"


orders = load(sys.argv[1]) + load(sys.argv[2])
print('Share of the fills the old rounding refused and the step-down takes, by budget: ' + ' / '.join(f'${b}' for b in BUDGETS))
for mode in ('intraday', 'swing'):
    for sym in ('EURUSD', 'GBPUSD', 'USDJPY', 'XAUUSD'):
        xs = [o for o in orders if o['mode'] == mode and o['sym'] == sym]
        if xs:
            print(f"  {mode:8} {sym}: " + ' / '.join(f"{100 * sum(1 for o in xs if taken(o, b, True) and not taken(o, b, False)) / len(xs):4.1f}%" for b in BUDGETS))

verdict = True
pooled = {}
for b in BUDGETS:
    print(f'\nBudget ${b}: the trades the step-down brings back')
    for split in ('train', 'validation'):
        back = [o for o in orders if o['split'] == split and taken(o, b, True) and not taken(o, b, False)]
        pooled.setdefault(split, []).extend(back)
        print('  ' + show(split, cl(back)) + '   by mode: ' + ', '.join(f"{m} {sum(1 for o in back if o['mode'] == m)}" for m in ('intraday', 'swing')))
print('\nThe four budgets pooled (the stop widths they add do not overlap), against every fill of the same replays')
for split in ('train', 'validation'):
    c = cl(pooled[split])
    print('  ' + show(f'{split}: brought back', c))
    print('  ' + show(f'{split}: all fills', cl([o for o in orders if o['split'] == split])))
    if c['n'] and c['t'] <= -2.0:
        verdict = False
print('\nRegistered condition (pooled t <= -2.0 in training or validation = the fix goes): ' + ('not met — the step-down stays' if verdict else 'MET — the trades it adds lose'))
