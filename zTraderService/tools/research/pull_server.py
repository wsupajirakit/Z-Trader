"""
Pull the research data of a zTrader server to this computer, with a read-only data key.

  python3 -I zTraderService/tools/research/pull_server.py [--from YYYY-MM-DD] [--to YYYY-MM-DD]
          [--symbols EURUSD,XAUUSD] [--archive N] [--out DIR] [--local-dir DIR]

What it downloads (all of it GET, all of it through /api/research/*, the only routes a data key opens):
  trades.json            the trade log export of the range: every trade with why it was opened, its
                         trade reviews, what closed it, the settings of its round, and the figures
  trades.csv             the same trades, one flat row each, for a spreadsheet
  cancelled-orders.json  the waiting orders of the range the bot cancelled before they filled, with why
  why-no-trade/<day>.json  the "why no trade" tally of each UTC day of the range (at most 31 days)
  archive/               with --archive N: the list of the newest N rounds and each of those rounds
  manifest.json          what was asked, what came back (rows, bytes, cut or not) and when

They go to <local-dir>/server-data/<today>/ (or --out). <local-dir> is `.local/` at the top of the
repository: it is git-ignored, so nothing pulled can be committed by accident.

--from / --to are whole UTC days, both included; without them the last 7 days are pulled.

Set-up, once:
  1. In the web app of the server, signed in as an admin: Settings, Data access keys, Create key.
     Give it a label (this computer) and an expiry. The key is shown ONCE: copy it then.
  2. Put it here, as the only line of the file, readable by you alone:
         mkdir -p .local && chmod 700 .local
         printf '%s\n' 'zt_data_...' > .local/data-key && chmod 600 .local/data-key
  3. Put the address of the server in .local/server-url, one line, e.g. https://ztrader.example.com
  A key that is lost or no longer needed: revoke it on the same page and create another.

Safety:
  - the key is never printed, never written to the manifest and never put in a URL; it travels in the
    Authorization header only
  - a key file that others can read (a mode wider than 600), that is not yours, or that is a link is
    refused before anything is sent
  - the server must be https; plain http is accepted for this computer itself only (127.0.0.1,
    localhost), which is what the test stub uses
  - redirects are not followed: the key goes to the host in server-url and to no other
  - the data key reads research data only; it cannot trade, switch the loop or change a setting

Standard library only. `-I` runs it isolated from the environment and from user packages.
"""
import argparse
import calendar
import json
import os
import stat
import sys
import time
import urllib.error
import urllib.parse
import urllib.request

ROOT = os.path.abspath(os.path.join(os.path.dirname(os.path.abspath(__file__)), '..', '..', '..'))
KEY_PREFIX = 'zt_data_'
DAY_MS = 86_400_000
MAX_TALLY_DAYS = 31
MAX_ARCHIVE = 200
TIMEOUT_S = 60
LOCAL_HOSTS = {'127.0.0.1', 'localhost', '::1'}


class Refused(Exception):
    """something is not as it must be: said in one line, and nothing more is done"""


def say(text):
    print(text, flush=True)


def read_line(path, what):
    try:
        with open(path, 'r', encoding='utf-8') as f:
            lines = [ln.strip() for ln in f.read().splitlines() if ln.strip()]
    except FileNotFoundError:
        raise Refused(f'{what} not found: {show(path)} (see the header of this tool for the set-up)')
    if len(lines) != 1:
        raise Refused(f'{show(path)} must hold exactly one line')
    return lines[0]


def show(path):
    """a path as it may be printed: relative to the repository, never a home directory"""
    rel = os.path.relpath(path, ROOT)
    return rel if not rel.startswith('..') else os.path.join('...', os.path.basename(path))


def read_key(path):
    """the data key, from a file that only its owner can read"""
    try:
        st = os.lstat(path)
    except FileNotFoundError:
        raise Refused(f'data key not found: {show(path)} (see the header of this tool for the set-up)')
    if stat.S_ISLNK(st.st_mode) or not stat.S_ISREG(st.st_mode):
        raise Refused(f'{show(path)} must be a plain file, not a link')
    if hasattr(os, 'getuid') and st.st_uid != os.getuid():
        raise Refused(f'{show(path)} belongs to another user')
    if st.st_mode & 0o077:
        raise Refused(f'{show(path)} can be read by others (mode {st.st_mode & 0o777:o}): run chmod 600 on it')
    key = read_line(path, 'data key')
    if not key.startswith(KEY_PREFIX) or len(key) != len(KEY_PREFIX) + 43:
        raise Refused(f'{show(path)} does not hold a data key (it starts with {KEY_PREFIX})')
    return key


def read_server(path):
    url = read_line(path, 'server address').rstrip('/')
    parts = urllib.parse.urlsplit(url)
    if parts.scheme not in ('http', 'https') or not parts.hostname:
        raise Refused(f'{show(path)} must hold an address like https://ztrader.example.com')
    if parts.username or parts.password or parts.query or parts.fragment or parts.path not in ('', '/'):
        raise Refused(f'{show(path)} must hold the address of the server alone: no path, no user, no query')
    if parts.scheme != 'https' and parts.hostname not in LOCAL_HOSTS:
        raise Refused('the server address must be https: a key sent over plain http can be read on the way')
    return f'{parts.scheme}://{parts.netloc}'


class NoRedirect(urllib.request.HTTPRedirectHandler):
    def redirect_request(self, req, fp, code, msg, headers, newurl):
        raise Refused(f'the server answered with a redirect ({code}): not followed, the key goes to one host only')


class Server:
    def __init__(self, base, key, min_interval):
        self.base = base
        self.key = key
        self.min_interval = min_interval
        self.last = 0.0
        self.requests = 0
        self.opener = urllib.request.build_opener(NoRedirect)

    def scrub(self, text):
        return str(text).replace(self.key, '[data key]')

    def get(self, path, query=None):
        """(body bytes, headers) of a GET; raises Refused with the server's own words on a refusal"""
        qs = urllib.parse.urlencode({k: v for k, v in (query or {}).items() if v not in (None, '')})
        url = f'{self.base}{path}{"?" + qs if qs else ""}'
        for attempt in (1, 2):
            wait = self.min_interval - (time.monotonic() - self.last)
            if wait > 0:
                time.sleep(wait)
            self.last = time.monotonic()
            self.requests += 1
            req = urllib.request.Request(url, method='GET', headers={
                'Authorization': f'Bearer {self.key}',
                'Accept': '*/*',
                'User-Agent': 'ztrader-pull-server/1',
            })
            try:
                with self.opener.open(req, timeout=TIMEOUT_S) as res:
                    return res.read(), res.headers
            except urllib.error.HTTPError as e:
                body = e.read()[:2000].decode('utf-8', 'replace')
                if e.code == 429 and attempt == 1:
                    pause = min(90, max(1, int(e.headers.get('Retry-After') or 60)))
                    say(f'  the server asks to wait {pause} s (60 requests a minute per key)')
                    time.sleep(pause if self.min_interval > 0 else 0)
                    continue
                try:
                    message = json.loads(body).get('message')
                except (ValueError, AttributeError):
                    message = None
                if isinstance(message, list):
                    message = '; '.join(str(m) for m in message)
                raise Refused(self.scrub(f'{path}: the server answered {e.code}{": " + str(message) if message else ""}'))
            except urllib.error.URLError as e:
                raise Refused(self.scrub(f'{path}: the server could not be reached ({e.reason})'))
        raise Refused(f'{path}: no answer')


def day_ms(text, what):
    try:
        return calendar.timegm(time.strptime(text, '%Y-%m-%d')) * 1000
    except ValueError:
        raise Refused(f'{what} must be a day like 2026-12-01')


def utc_day(ms):
    return time.strftime('%Y-%m-%d', time.gmtime(ms / 1000))


def write(path, data):
    """a file only its owner can read: what is pulled is the account's own trading record"""
    os.makedirs(os.path.dirname(path), mode=0o700, exist_ok=True)
    fd = os.open(path, os.O_WRONLY | os.O_CREAT | os.O_TRUNC, 0o600)
    with os.fdopen(fd, 'wb') as f:
        f.write(data)
    os.chmod(path, 0o600)
    return len(data)


def main(argv):
    p = argparse.ArgumentParser(description='Pull the research data of a zTrader server with a read-only data key.')
    p.add_argument('--from', dest='start', help='first UTC day, YYYY-MM-DD (default: 7 days ago)')
    p.add_argument('--to', dest='end', help='last UTC day, YYYY-MM-DD, included (default: today)')
    p.add_argument('--symbols', default='', help='only these instruments, comma separated (default: all)')
    p.add_argument('--archive', type=int, default=0, help=f'also the newest N rounds of the archive (at most {MAX_ARCHIVE})')
    p.add_argument('--local-dir', default=os.path.join(ROOT, '.local'), help='where server-url and data-key are')
    p.add_argument('--out', help='where the files go (default: <local-dir>/server-data/<today>/)')
    p.add_argument('--min-interval', type=float, default=1.2, help='seconds between requests (the key allows 60 a minute)')
    a = p.parse_args(argv)

    now_ms = int(time.time() * 1000)
    today = utc_day(now_ms)
    start = day_ms(a.start, '--from') if a.start else day_ms(utc_day(now_ms - 7 * DAY_MS), '--from')
    last = day_ms(a.end, '--to') if a.end else day_ms(today, '--to')
    if last < start:
        raise Refused('--to is before --from')
    end = last + DAY_MS  # the server's `to` is exclusive
    symbols = ','.join(s.strip().upper() for s in a.symbols.split(',') if s.strip())
    if not 0 <= a.archive <= MAX_ARCHIVE:
        raise Refused(f'--archive is a number from 0 to {MAX_ARCHIVE}')

    local = os.path.abspath(a.local_dir)
    key = read_key(os.path.join(local, 'data-key'))
    base = read_server(os.path.join(local, 'server-url'))
    out = os.path.abspath(a.out) if a.out else os.path.join(local, 'server-data', today)
    server = Server(base, key, max(0.0, a.min_interval))
    scope = {'from': start, 'to': end, 'symbol': symbols}
    files = []

    def keep(name, body, **facts):
        files.append({'file': name, 'bytes': write(os.path.join(out, name), body), **facts})

    say(f'Pulling {utc_day(start)} to {utc_day(last)} ({symbols or "every instrument"}) from {base}')

    body, headers = server.get('/api/research/trades/export', {'format': 'json', **scope})
    doc = json.loads(body)
    counts = doc.get('counts', {})
    keep('trades.json', body, trades=counts.get('trades'), cancelled_orders=counts.get('cancelled_orders'),
         truncated=bool(counts.get('trades_truncated')))
    say(f'  trades.json: {counts.get("trades")} trades, {counts.get("cancelled_orders")} cancelled orders'
        + (' (cut at the row limit: pull a shorter range for the rest)' if counts.get('trades_truncated') else ''))

    body, headers = server.get('/api/research/trades/export', {'format': 'csv', **scope})
    keep('trades.csv', body, rows=int(headers.get('X-Export-Rows') or 0),
         truncated=headers.get('X-Export-Truncated') == 'true')
    say(f'  trades.csv: {headers.get("X-Export-Rows")} rows')

    body, _ = server.get('/api/research/cancelled-orders', scope)
    cancelled = json.loads(body)
    keep('cancelled-orders.json', body, cancelled_orders=cancelled.get('count'), truncated=bool(cancelled.get('truncated')))
    say(f'  cancelled-orders.json: {cancelled.get("count")} orders')

    days = [utc_day(ms) for ms in range(start, end, DAY_MS)]
    skipped_days = max(0, len(days) - MAX_TALLY_DAYS)
    for day in days[-MAX_TALLY_DAYS:]:
        body, _ = server.get('/api/research/why-no-trade', {'day': day})
        keep(os.path.join('why-no-trade', f'{day}.json'), body, day=day)
    say(f'  why-no-trade: {min(len(days), MAX_TALLY_DAYS)} days'
        + (f' (the newest {MAX_TALLY_DAYS}; {skipped_days} earlier days left out)' if skipped_days else ''))

    rounds = 0
    if a.archive:
        body, _ = server.get('/api/research/archive', {'limit': a.archive})
        listing = json.loads(body)
        keep(os.path.join('archive', 'index.json'), body, rounds=len(listing) if isinstance(listing, list) else None)
        for item in listing if isinstance(listing, list) else []:
            name = str(item.get('file') or '')
            mode, _, leaf = name.partition('/')
            # names are the server's own (<mode>/<stamp>_<mode>.json); anything else is not fetched or written
            if not (mode.isalpha() and leaf.endswith('.json') and leaf.replace('_', '').replace('.json', '').isalnum()):
                continue
            body, _ = server.get(f'/api/research/archive/{mode}/{leaf}', {'full': 1})
            keep(os.path.join('archive', mode, leaf), body)
            rounds += 1
        say(f'  archive: {rounds} rounds')

    manifest = {
        'tool': 'pull_server.py',
        'pulled_at': time.strftime('%Y-%m-%dT%H:%M:%SZ', time.gmtime()),
        'server': base,
        'asked': {
            'from': utc_day(start),
            'to': utc_day(last),
            'from_ms': start,
            'to_ms': end,
            'symbols': symbols.split(',') if symbols else None,
            'archive_rounds': a.archive,
        },
        'answer': {
            'filter_in_words': doc.get('filter', {}).get('in_words'),
            'generated_at': doc.get('export', {}).get('generated_at'),
            'app_version': doc.get('export', {}).get('app_version'),
            'trades': counts.get('trades'),
            'cancelled_orders': counts.get('cancelled_orders'),
            'trades_truncated': bool(counts.get('trades_truncated')),
            'tally_days': min(len(days), MAX_TALLY_DAYS),
            'archive_rounds': rounds,
        },
        'requests': server.requests,
        'files': files,
    }
    write(os.path.join(out, 'manifest.json'), (json.dumps(manifest, indent=2) + '\n').encode('utf-8'))
    say(f'Done: {len(files) + 1} files in {show(out)} ({server.requests} requests)')
    return 0


if __name__ == '__main__':
    try:
        sys.exit(main(sys.argv[1:]))
    except Refused as e:
        print(f'pull_server: {e}', file=sys.stderr)
        sys.exit(2)
