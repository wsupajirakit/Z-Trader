"""Addendum U of tools/research/plan.md: one fixed answer at one moment of the trade review of an
open position, and how right a reviewer has to be.

  python3 -I tools/replay/review_moments.py <dir-u>

<dir-u> holds full replays written by ta_replay.js, two panels:
  intraday-none.jsonl                 --modes intraday --sessions london --max-open 4
  intraday-<moment>-<answer>.jsonl    the same with --review <moment>=<answer>
  swing-none.jsonl                    --modes swing --max-open 4 --cancel-stale swing,position --max-wait swing=720
  swing-<moment>-<answer>.jsonl       the same with --review <moment>=<answer>

U1: every variant against the untouched run of its panel, by the R of each UTC fill day (variant
minus untouched, over the days either has a fill). A variant passes when it is higher with
p < 0.05 in training and higher in validation; it is harmful when it is lower with p < 0.05 in
training and lower in validation.
U2 (a description): the fills that are in both runs and at which the answer changed something,
one to one: how often the answer was better, the same or worse, what it gained and lost, and the
share of right calls at which acting breaks even.
Training 2018-2022, validation 2023-2024; 2025-2026 is not read.
The last block of each panel puts the two periods together (2018-2024, a description): the figures
the review's question quotes (MOMENT_RECORD in src/gold/domain/trade-review.ts), also written to
<dir-u>/moment-record.json.
"""
import json, math, os, sys

SRC = sys.argv[1]
T_VAL, T_TEST = 1672531200000, 1735689600000
FILLED = ('tp', 'sl', 'be', 'trail', 'time', 'review', 'rstop')
SPLITS = ('train', 'validation')
YEARS = {'train': 5, 'validation': 2}
WEEKS = {'train': 5 * 52.18, 'validation': 2 * 52.18}
VARIANTS = [('opposite_signal', 'close'), ('opposite_signal', 'tight'), ('opposite_signal', 'half'),
            ('opposite_signal', 'lock'), ('gave_back', 'close'), ('gave_back', 'tight'), ('gave_back', 'lock'),
            ('near_stop', 'close'), ('profit_1r', 'tight'), ('profit_1r', 'half')]
PANELS = (('intraday', 'intraday, London open, EURUSD GBPUSD USDJPY XAUUSD'),
          ('swing', 'swing, live rules, EURUSD GBPUSD USDJPY'))
EPS = 1e-9
RECORD = {}


def load(name):
    path = os.path.join(SRC, name)
    if not os.path.exists(path):
        return None
    out = []
    for line in open(path):
        t = json.loads(line)
        if t.get('outcome') not in FILLED or t['fillTs'] >= T_TEST:
            continue
        t['day'] = t['fillTs'] // 86_400_000
        t['split'] = 'train' if t['fillTs'] < T_VAL else 'validation'
        out.append(t)
    return out


def part(x, split):
    return [t for t in x if t['split'] == split]


def cl(x):
    n = len(x)
    if n < 2:
        return None
    s = sum(t['r'] for t in x)
    by = {}
    for t in x:
        by[t['day']] = by.get(t['day'], 0.0) + t['r']
    return dict(n=n, sum=s, mean=s / n, t=s / math.sqrt(sum(v * v for v in by.values())),
                win=100 * sum(1 for t in x if t['r'] > 0) / n)


def f(c, weeks):
    if not c:
        return 'n    0'
    return (f"n {c['n']:4d} {c['n'] / weeks:4.1f}/wk  in profit {c['win']:3.0f}%  mean {c['mean']:+.3f}R  "
            f"t {c['t']:+5.2f}  sum {c['sum']:+7.1f}R")


def by_day(x):
    out = {}
    for t in x:
        out[t['day']] = out.get(t['day'], 0.0) + t['r']
    return out


def against(x, base, split):
    """variant minus untouched by fill day: total, t, p one-sided for "the variant is better" """
    a, b = by_day(part(x, split)), by_day(part(base, split))
    days = sorted(set(a) | set(b))
    d = [a.get(k, 0.0) - b.get(k, 0.0) for k in days]
    n = len(d)
    mean = sum(d) / n
    sd = math.sqrt(sum((v - mean) ** 2 for v in d) / (n - 1))
    t = mean / (sd / math.sqrt(n)) if sd > 0 else 0.0
    p = 0.5 * math.erfc(t / math.sqrt(2))
    changed = sum(1 for v in d if abs(v) > EPS)
    return dict(total=sum(d), days=n, changed=changed, t=t, p=p)


def key(t):
    return (t['symbol'], t['dir'], t['fillTs'], round(t['entry'], 6))


def note(t, moment):
    """the review note of this moment on a fill of a variant run, or None"""
    for n in t.get('rv') or []:
        if n['m'] == moment:
            return n
    return None


for panel, title in PANELS:
    base = load(f'{panel}-none.jsonl')
    if base is None:
        continue
    print(f'=== {title} ===\n')
    print('  untouched (the lock at +1R and the trail from +1.5R only)')
    for s in SPLITS:
        print(f"    {s:10} {f(cl(part(base, s)), WEEKS[s])}")
    runs = {}
    for moment, answer in VARIANTS:
        x = load(f'{panel}-{moment}-{answer}.jsonl')
        if x is not None:
            runs[(moment, answer)] = x

    print('\n  U1: a fixed answer at one moment, by the full replay\n')
    verdicts = {}
    for (moment, answer), x in runs.items():
        name = f'{moment}={answer}'
        res = {s: against(x, base, s) for s in SPLITS}
        tr, va = res['train'], res['validation']
        passed = tr['total'] > 0 and tr['p'] < 0.05 and va['total'] > 0
        harmful = tr['total'] < 0 and (1 - tr['p']) < 0.05 and va['total'] < 0
        verdicts[(moment, answer)] = 'PASSES' if passed else 'HARMFUL' if harmful else 'neither'
        print(f'  {name}')
        for s in SPLITS:
            r = res[s]
            print(f"    {s:10} {f(cl(part(x, s)), WEEKS[s])}")
            print(f"    {'':10} against untouched: {r['total']:+7.1f}R over {r['days']} days ({r['changed']} differ)  "
                  f"t {r['t']:+5.2f}  p(better) {r['p']:.3f}  p(worse) {1 - r['p']:.3f}")
        print(f"    -> {verdicts[(moment, answer)]}\n")

    print('  U2: the same fill with and without the answer (one to one; a description)\n')
    bk = {key(t): t for t in base}
    for (moment, answer), x in runs.items():
        name = f'{moment}={answer}'
        print(f'  {name}')
        for s in SPLITS:
            xs = part(x, s)
            fired = [t for t in xs if note(t, moment)]
            acted = [t for t in fired if note(t, moment).get('a')]
            pairs = [(t, bk[key(t)]) for t in acted if key(t) in bk]
            d = [t['r'] - b['r'] for t, b in pairs]
            better = [v for v in d if v > EPS]
            worse = [-v for v in d if v < -EPS]
            same = len(d) - len(better) - len(worse)
            n = len(d)
            line = (f"    {s:10} fills {len(xs)}  moment fired {len(fired)} ({100 * len(fired) / max(1, len(xs)):.0f} per 100 fills)  "
                    f"answer applied {len(acted)}  paired {n}")
            print(line)
            if not n:
                continue
            g = sum(better) / len(better) if better else 0.0
            l = sum(worse) / len(worse) if worse else 0.0
            need = l / (g + l) if (g + l) > 0 else float('nan')
            open_r = sum(note(t, moment)['r'] for t, _ in pairs) / n
            print(f"    {'':10} open result when asked {open_r:+.2f}R  |  better {100 * len(better) / n:3.0f}% (+{g:.2f}R each)  "
                  f"same {100 * same / n:3.0f}%  worse {100 * len(worse) / n:3.0f}% (-{l:.2f}R each)  |  sum {sum(d):+.1f}R")
            decided = len(better) + len(worse)
            right = 100 * len(better) / decided if decided else float('nan')
            print(f"    {'':10} of the cases that differ, acting was right in {right:.0f}%; acting breaks even at {100 * need:.0f}% right  |  "
                  f"perfect foresight: {sum(better) / YEARS[s]:+.1f}R a year, acting every time: {sum(d) / YEARS[s]:+.1f}R a year")
        print()

    print('  verdicts: ' + ', '.join(f'{m}={a}: {v}' for (m, a), v in verdicts.items()) + '\n')

    print('  2018-2024 together (a description; what the review\'s question quotes)\n')
    for (moment, answer), x in runs.items():
        fired = [t for t in x if note(t, moment)]
        acted = [t for t in fired if note(t, moment).get('a')]
        pairs = [(t, bk[key(t)]) for t in acted if key(t) in bk]
        d = [t['r'] - b['r'] for t, b in pairs]
        better = [v for v in d if v > EPS]
        worse = [-v for v in d if v < -EPS]
        total = sum(against(x, base, s)['total'] for s in SPLITS)
        row = dict(fired=len(fired), per100=round(100 * len(fired) / max(1, len(x))), applied=len(pairs),
                   total=round(total, 1), verdict=verdicts[(moment, answer)])
        if d and (better or worse):
            g = sum(better) / len(better) if better else 0.0
            l = sum(worse) / len(worse) if worse else 0.0
            row.update(open=round(sum(note(t, moment)['r'] for t, _ in pairs) / len(d), 2),
                       right=round(100 * len(better) / (len(better) + len(worse))),
                       gain=round(g, 2), loss=round(l, 2),
                       needs=round(100 * l / (g + l)) if (g + l) > 0 else None)
        RECORD.setdefault(panel, {}).setdefault(moment, {})[answer] = row
        print(f"    {moment + '=' + answer:22} {json.dumps(row)}")
    print()

with open(os.path.join(SRC, 'moment-record.json'), 'w') as out:
    json.dump(RECORD, out, indent=2)
