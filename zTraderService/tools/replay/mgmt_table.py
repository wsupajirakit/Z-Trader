"""Addendum E1 table: python3 -I tools/replay/mgmt_table.py <out.json of mgmt_ablation.js>"""
import json, sys, math
d = json.load(open(sys.argv[1]))
cells = {(c['group'], c['mode'], c['variant'], c['split']): c for c in d['cells']}
NAME = {'M0': 'current', 'M1': 'fixed', 'M2': 'be-only', 'M3': 'trail-only', 'M4': 'no-tp', 'M5': 'tp1', 'M6': 'day-flat', 'M7': 'london-flat', 'M8': 'friday-flat'}
p1 = lambda t: 0.5 * math.erfc(t / math.sqrt(2))
for mode in ('scalp', 'intraday', 'swing'):
    print(f'\n=== {mode} ===')
    print(f"{'variant':16} | {'TRADED train':^40} | {'TRADED validation':^40} | {'UNTUNED train':^24} | {'UNTUNED valid.':^24}")
    print(f"{'':16} | {'n':>5} {'win':>4} {'meanR':>7} {'tR':>5} {'d':>7} {'tD':>5} | {'n':>5} {'win':>4} {'meanR':>7} {'tR':>5} {'d':>7} {'tD':>5} | {'meanR':>7} {'d':>7} {'tD':>5} | {'meanR':>7} {'d':>7} {'tD':>5}")
    for v in NAME:
        a = cells.get(('traded', mode, v, 'train'))
        if not a: continue
        b = cells[('traded', mode, v, 'validation')]
        c = cells[('untuned', mode, v, 'train')]
        e = cells[('untuned', mode, v, 'validation')]
        f = lambda x: f"{x['n']:5d} {100*x['win']:3.0f}% {x['meanR']:+7.3f} {x['tR']:+5.1f} {x['meanD']:+7.3f} {x['tD']:+5.1f}"
        g = lambda x: f"{x['meanR']:+7.3f} {x['meanD']:+7.3f} {x['tD']:+5.1f}"
        print(f"{v+' '+NAME[v]:16} | {f(a)} | {f(b)} | {g(c)} | {g(e)}")
    m0 = cells[('traded', mode, 'M0', 'train')]
    print('   M0 outcomes train:', m0['outcomes'], 'hold median h %.1f p90 %.1f' % (m0['holdMedianH'], m0['holdP90H']))
