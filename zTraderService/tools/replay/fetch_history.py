"""
Downloads broker history (cTrader, through the running service) for the TA replay.

  python3 -I tools/replay/fetch_history.py <out-dir> [months-of-M5=12] [SYMBOL,SYMBOL...] [TF,TF...]

Needs the service on :6500 signed in to cTrader, and API_KEY in .env. One file per symbol and
timeframe: <out-dir>/<SYMBOL>_<TF>.json = [[ts_ms, open, high, low, close, volume], ...] oldest first.
M5 is paged back with the `to` parameter (the broker answers at most ~14,000 bars per request);
the slower timeframes come in the broker's own bar alignment, which is what the live bot sees.

Every request carries `to`. Without it GET /api/v1/klines also subscribes the symbol to the
legacy strategy engine (STRATEGY_MODE, SONIC by default), and that engine places market orders.
"""
import json, os, sys, time, urllib.request

ROOT = os.path.abspath(os.path.join(os.path.dirname(__file__), '..', '..'))
OUT = sys.argv[1]
MONTHS = float(sys.argv[2]) if len(sys.argv) > 2 else 12
SYMBOLS = sys.argv[3].split(',') if len(sys.argv) > 3 else ['EURUSD', 'GBPUSD', 'USDJPY', 'XAUUSD']
ONLY_TF = sys.argv[4].split(',') if len(sys.argv) > 4 else None
PAGE = 13000
# timeframe -> (minutes per bar, bars wanted)
PLAN = {
    'M5': (5, int(MONTHS * 30.5 * 24 * 12 * 5 / 7)),
    'M15': (15, int((MONTHS * 30.5 + 10) * 24 * 4 * 5 / 7)),
    'M30': (30, int((MONTHS * 30.5 + 15) * 24 * 2 * 5 / 7)),
    'H1': (60, 14000),
    'H4': (240, 6000),
    'D1': (1440, 3000),
    'W1': (10080, 600),
}

key = ''
for line in open(os.path.join(ROOT, '.env')):
    if line.startswith('API_KEY='):
        key = line.split('=', 1)[1].strip().strip('"\'')


def get(symbol, tf, limit, to):
    url = f'http://127.0.0.1:6500/api/v1/klines?symbol={symbol}&period={tf}&limit={limit}&to={to}'
    for attempt in range(3):
        try:
            req = urllib.request.Request(url, headers={'x-api-key': key})
            with urllib.request.urlopen(req, timeout=120) as r:
                return json.load(r)
        except Exception as e:  # the broker times out now and then: wait and ask again
            err = e
            time.sleep(3 + 3 * attempt)
    raise SystemExit(f'{symbol} {tf}: {err}')


os.makedirs(OUT, exist_ok=True)
for s in SYMBOLS:
    for tf, (minutes, want) in PLAN.items():
        if ONLY_TF and tf not in ONLY_TF:
            continue
        bars, to = {}, int(time.time() * 1000)  # always set: see the header
        while len(bars) < want:
            page = get(s, tf, min(PAGE, want + 50), to)  # a window wider than the history gets only a few bars back
            fresh = [b for b in page if b['timestamp'] not in bars]
            if not fresh:
                break
            for b in fresh:
                bars[b['timestamp']] = [b['timestamp'], b['open'], b['high'], b['low'], b['close'], b.get('volume', 0)]
            to = min(bars) - 1
            time.sleep(0.4)
        rows = [bars[t] for t in sorted(bars)]
        json.dump(rows, open(os.path.join(OUT, f'{s}_{tf}.json'), 'w'), separators=(',', ':'))
        first = time.strftime('%Y-%m-%d', time.gmtime(rows[0][0] / 1000)) if rows else '-'
        print(f'{s} {tf}: {len(rows)} bars from {first}', flush=True)
