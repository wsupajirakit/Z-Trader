"""
Deep broker history (cTrader, through the running service) for the research harness.

  python3 -I tools/research/fetch_deep.py <out-dir> <start YYYY-MM-DD> <SYMBOL,SYMBOL...> <TF,TF...> [threads=3]

One gzip file per symbol and timeframe:
  <out-dir>/<SYMBOL>_<TF>.json.gz = [[ts_ms, open, high, low, close, tick_volume], ...] oldest first.
Bars are the broker's own (bid prices, UTC epoch ms at the bar open), the same bars the live bot sees.

Needs the service on :6500 signed in to cTrader, and API_KEY in .env.

Every request carries `to`. Without it GET /api/v1/klines also subscribes the symbol to the legacy
strategy engine (STRATEGY_MODE, SONIC by default), and that engine places market orders.

A file that already reaches back to <start> and up to the last few days is left alone, so the command
can be run again after a failure.
"""
import calendar, gzip, json, os, sys, threading, time, urllib.error, urllib.request

ROOT = os.path.abspath(os.path.join(os.path.dirname(__file__), '..', '..'))
OUT = sys.argv[1]
START_MS = calendar.timegm(time.strptime(sys.argv[2], '%Y-%m-%d')) * 1000
SYMBOLS = sys.argv[3].split(',')
TFS = sys.argv[4].split(',')
THREADS = int(sys.argv[5]) if len(sys.argv) > 5 else 3
MINUTES = {'M1': 1, 'M5': 5, 'M15': 15, 'M30': 30, 'H1': 60, 'H4': 240, 'D1': 1440}
PAGE = 13000  # bars of wall-clock per request; the broker answers at most ~14,000 bars
DAY = 86_400_000

key = ''
for line in open(os.path.join(ROOT, '.env')):
    if line.startswith('API_KEY='):
        key = line.split('=', 1)[1].strip().strip('"\'')

print_lock = threading.Lock()


def say(msg):
    with print_lock:
        print(msg, flush=True)


def get(symbol, tf, to):
    assert to > 0, 'every request must carry `to`'
    url = f'http://127.0.0.1:6500/api/v1/klines?symbol={symbol}&period={tf}&limit={PAGE}&to={int(to)}'
    err = None
    for attempt in range(6):
        try:
            req = urllib.request.Request(url, headers={'x-api-key': key})
            with urllib.request.urlopen(req, timeout=180) as r:
                return json.load(r)
        except urllib.error.HTTPError as e:
            if e.code == 404:
                raise SystemExit(f'{symbol}: not a symbol of this broker')
            err = f'HTTP {e.code}'
        except Exception as e:  # the broker times out now and then: wait and ask again
            err = type(e).__name__
        time.sleep(4 + 6 * attempt)
    raise RuntimeError(f'{symbol} {tf}: {err}')


def covered(path):
    if not os.path.exists(path):
        return False
    try:
        rows = json.load(gzip.open(path, 'rt'))
    except Exception:
        return False
    return bool(rows) and rows[0][0] <= START_MS + 21 * DAY and rows[-1][0] >= time.time() * 1000 - 6 * DAY


def fetch(symbol, tf):
    path = os.path.join(OUT, f'{symbol}_{tf}.json.gz')
    if covered(path):
        say(f'{symbol} {tf}: already there')
        return
    step = PAGE * MINUTES[tf] * 60_000
    bars, to, empty = {}, int(time.time() * 1000), 0
    while to > START_MS and empty < 4:
        page = get(symbol, tf, to)
        fresh = [b for b in page if b['timestamp'] not in bars]
        for b in fresh:
            bars[b['timestamp']] = [b['timestamp'], b['open'], b['high'], b['low'], b['close'], b.get('volume', 0)]
        empty = 0 if fresh else empty + 1
        # the next window ends where this one began (a window with no bars, such as a holiday week, is skipped)
        to = min(to - step, (min(b['timestamp'] for b in page) - 1) if page else to - step)
        time.sleep(0.15)
    rows = [bars[t] for t in sorted(bars) if t >= START_MS]
    tmp = path + '.part'
    with gzip.open(tmp, 'wt', compresslevel=6) as f:
        json.dump(rows, f, separators=(',', ':'))
    os.replace(tmp, path)
    day = lambda t: time.strftime('%Y-%m-%d', time.gmtime(t / 1000))
    say(f'{symbol} {tf}: {len(rows)} bars {day(rows[0][0]) if rows else "-"} .. {day(rows[-1][0]) if rows else "-"}')


os.makedirs(OUT, exist_ok=True)
jobs = [(s, tf) for s in SYMBOLS for tf in TFS]
lock = threading.Lock()
failed = []


def worker():
    while True:
        with lock:
            if not jobs:
                return
            s, tf = jobs.pop(0)
        try:
            fetch(s, tf)
        except SystemExit as e:
            say(str(e))
            failed.append(f'{s} {tf}')
        except Exception as e:
            say(f'FAILED {s} {tf}: {e}')
            failed.append(f'{s} {tf}')


threads = [threading.Thread(target=worker) for _ in range(THREADS)]
for t in threads:
    t.start()
for t in threads:
    t.join()
say('done' + (f' — failed: {", ".join(failed)}' if failed else ''))
