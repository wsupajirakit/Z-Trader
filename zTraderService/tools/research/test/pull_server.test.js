'use strict';
// pull_server.py against a stub server on 127.0.0.1: what it asks for, what it writes, and what it
// refuses to do. No real network: the stub is the only server, and a key file that others can read,
// a plain-http address or a redirect stop the tool before the key goes anywhere.

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const http = require('node:http');
const os = require('node:os');
const path = require('node:path');
const { spawn } = require('node:child_process');

const TOOL = path.resolve(__dirname, '..', 'pull_server.py');
const KEY = `zt_data_${'Ab12Cd34'.repeat(5)}xyz`; // made up: the prefix and 43 characters

/** a stub of the research routes; `over` replaces the handler of a path */
async function stub(t, over = {}) {
    const seen = [];
    const routes = {
        '/api/research/trades/export': (q, res) => {
            if (q.get('format') === 'csv') {
                res.writeHead(200, { 'Content-Type': 'text/csv; charset=utf-8', 'X-Export-Rows': '2', 'X-Export-Truncated': 'false' });
                return res.end('position_id,symbol\r\n1,XAUUSD\r\n2,XAUUSD\r\n');
            }
            res.writeHead(200, { 'Content-Type': 'application/json', 'X-Export-Rows': '2', 'X-Export-Truncated': 'false' });
            return res.end(
                JSON.stringify({
                    export: { kind: 'ztrader.trade-log', schema: 1, generated_at: '2026-12-18T00:00:00.000Z', app_version: '1.1.0' },
                    filter: { in_words: 'Trades opened from 2026-12-01 00:00 UTC up to 2026-12-03 00:00 UTC · XAUUSD' },
                    counts: { trades: 2, cancelled_orders: 1, trades_truncated: false },
                    trades: [{ position_id: 1 }, { position_id: 2 }],
                    cancelled_orders: [{ order_uuid: 'gold-swing-1' }],
                }),
            );
        },
        '/api/research/cancelled-orders': (_q, res) => {
            res.writeHead(200, { 'Content-Type': 'application/json' });
            res.end(JSON.stringify({ count: 1, truncated: false, cancelled_orders: [{ order_uuid: 'gold-swing-1' }] }));
        },
        '/api/research/why-no-trade': (q, res) => {
            res.writeHead(200, { 'Content-Type': 'application/json' });
            res.end(JSON.stringify({ day: q.get('day'), rounds: 3, modes: [] }));
        },
        '/api/research/archive': (_q, res) => {
            res.writeHead(200, { 'Content-Type': 'application/json' });
            res.end(JSON.stringify([{ file: 'swing/20261201_090000_swing.json', mode: 'swing' }, { file: '../../etc/passwd', mode: 'x' }]));
        },
        '/api/research/archive/swing/20261201_090000_swing.json': (_q, res) => {
            res.writeHead(200, { 'Content-Type': 'application/json' });
            res.end(JSON.stringify({ mode: 'swing', decision: { action: 'NO_TRADE' } }));
        },
        ...over,
    };
    const server = http.createServer((req, res) => {
        const url = new URL(req.url, 'http://stub');
        seen.push({ method: req.method, path: url.pathname, query: Object.fromEntries(url.searchParams), auth: req.headers.authorization, url: req.url });
        if (req.headers.authorization !== `Bearer ${KEY}`) {
            res.writeHead(401, { 'Content-Type': 'application/json' });
            return res.end(JSON.stringify({ statusCode: 401, message: 'Invalid data key' }));
        }
        const handler = routes[url.pathname];
        if (!handler) {
            res.writeHead(404, { 'Content-Type': 'application/json' });
            return res.end(JSON.stringify({ statusCode: 404, message: 'Not Found' }));
        }
        return handler(url.searchParams, res);
    });
    await new Promise((r) => server.listen(0, '127.0.0.1', r));
    t.after(() => new Promise((r) => server.close(r)));
    return { seen, url: `http://127.0.0.1:${server.address().port}` };
}

/** a `.local` directory as the owner sets it up */
function localDir(t, { url, key = KEY, keyMode = 0o600 } = {}) {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'zt-pull-'));
    t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
    if (url !== undefined) fs.writeFileSync(path.join(dir, 'server-url'), `${url}\n`);
    if (key !== null) {
        fs.writeFileSync(path.join(dir, 'data-key'), `${key}\n`, { mode: 0o600 });
        fs.chmodSync(path.join(dir, 'data-key'), keyMode);
    }
    return dir;
}

function run(args) {
    return new Promise((resolve) => {
        const child = spawn('python3', ['-I', TOOL, '--min-interval', '0', ...args], { stdio: ['ignore', 'pipe', 'pipe'] });
        let out = '';
        let err = '';
        child.stdout.on('data', (d) => (out += d));
        child.stderr.on('data', (d) => (err += d));
        child.on('close', (code) => resolve({ code, out, err }));
    });
}
const mode = (file) => fs.statSync(file).mode & 0o777;

test('it pulls the export, the cancelled orders, the tally of each day and the archive, and writes what it did', async (t) => {
    const s = await stub(t);
    const dir = localDir(t, { url: s.url });
    const out = path.join(dir, 'pulled');
    const r = await run(['--local-dir', dir, '--out', out, '--from', '2026-12-01', '--to', '2026-12-02', '--symbols', 'xauusd', '--archive', '5']);
    assert.equal(r.code, 0, r.err);

    // every request: a GET to a research route, with the key in the header and never in the URL
    assert.ok(s.seen.length > 0);
    for (const q of s.seen) {
        assert.equal(q.method, 'GET');
        assert.ok(q.path.startsWith('/api/research/'), q.path);
        assert.equal(q.auth, `Bearer ${KEY}`);
        assert.ok(!q.url.includes(KEY));
    }
    // whole UTC days, both included: `to` is the start of the day after the last
    const from = Date.parse('2026-12-01T00:00:00.000Z');
    const to = Date.parse('2026-12-03T00:00:00.000Z');
    assert.deepEqual(s.seen[0], { method: 'GET', path: '/api/research/trades/export', query: { format: 'json', from: String(from), to: String(to), symbol: 'XAUUSD' }, auth: `Bearer ${KEY}`, url: s.seen[0].url });
    assert.deepEqual(s.seen[1].query, { format: 'csv', from: String(from), to: String(to), symbol: 'XAUUSD' });
    assert.deepEqual(
        s.seen.filter((q) => q.path === '/api/research/why-no-trade').map((q) => q.query.day),
        ['2026-12-01', '2026-12-02'],
    );
    // a name in the archive list that is not a round of the archive is neither fetched nor written
    assert.ok(!s.seen.some((q) => q.path.includes('passwd')));

    assert.equal(JSON.parse(fs.readFileSync(path.join(out, 'trades.json'), 'utf8')).trades.length, 2);
    assert.equal(fs.readFileSync(path.join(out, 'trades.csv'), 'utf8'), 'position_id,symbol\r\n1,XAUUSD\r\n2,XAUUSD\r\n');
    assert.equal(JSON.parse(fs.readFileSync(path.join(out, 'cancelled-orders.json'), 'utf8')).count, 1);
    assert.deepEqual(fs.readdirSync(path.join(out, 'why-no-trade')).sort(), ['2026-12-01.json', '2026-12-02.json']);
    assert.equal(JSON.parse(fs.readFileSync(path.join(out, 'archive', 'swing', '20261201_090000_swing.json'), 'utf8')).decision.action, 'NO_TRADE');
    // what is pulled is the account's trading record: readable by the owner alone
    assert.equal(mode(path.join(out, 'trades.json')), 0o600);
    assert.equal(mode(path.join(out, 'manifest.json')), 0o600);

    const manifest = JSON.parse(fs.readFileSync(path.join(out, 'manifest.json'), 'utf8'));
    assert.equal(manifest.server, s.url);
    assert.deepEqual(manifest.asked, { from: '2026-12-01', to: '2026-12-02', from_ms: from, to_ms: to, symbols: ['XAUUSD'], archive_rounds: 5 });
    assert.equal(manifest.answer.trades, 2);
    assert.equal(manifest.answer.cancelled_orders, 1);
    assert.equal(manifest.answer.trades_truncated, false);
    assert.equal(manifest.answer.tally_days, 2);
    assert.equal(manifest.answer.archive_rounds, 1);
    assert.equal(manifest.answer.filter_in_words, 'Trades opened from 2026-12-01 00:00 UTC up to 2026-12-03 00:00 UTC · XAUUSD');
    assert.equal(manifest.requests, s.seen.length);
    assert.match(manifest.pulled_at, /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}Z$/);
    assert.deepEqual(
        manifest.files.map((f) => f.file).sort(),
        ['archive/index.json', 'archive/swing/20261201_090000_swing.json', 'cancelled-orders.json', 'trades.csv', 'trades.json', 'why-no-trade/2026-12-01.json', 'why-no-trade/2026-12-02.json'],
    );
    assert.equal(manifest.files.find((f) => f.file === 'trades.csv').rows, 2);

    // the key is in nothing the tool printed or wrote
    const everything = [r.out, r.err, JSON.stringify(manifest)];
    for (const text of everything) assert.ok(!text.includes(KEY) && !text.includes(KEY.slice(8)), 'the key leaked');
    assert.match(r.out, /trades\.json: 2 trades, 1 cancelled orders/);
});

test('a key file others can read is refused before anything is sent', async (t) => {
    const s = await stub(t);
    for (const keyMode of [0o644, 0o640, 0o604]) {
        const dir = localDir(t, { url: s.url, keyMode });
        const r = await run(['--local-dir', dir]);
        assert.equal(r.code, 2);
        assert.match(r.err, /data-key can be read by others \(mode 6[04][04]\): run chmod 600 on it/);
        assert.ok(!r.err.includes(KEY) && !r.out.includes(KEY));
    }
    assert.equal(s.seen.length, 0, 'no request left this computer');
});

test('a key file that is a link, a missing one, and a file that holds no data key are refused', async (t) => {
    const s = await stub(t);
    const linked = localDir(t, { url: s.url, key: null });
    const real = path.join(linked, 'elsewhere');
    fs.writeFileSync(real, `${KEY}\n`, { mode: 0o600 });
    fs.symlinkSync(real, path.join(linked, 'data-key'));
    assert.match((await run(['--local-dir', linked])).err, /must be a plain file, not a link/);

    const none = localDir(t, { url: s.url, key: null });
    const missing = await run(['--local-dir', none]);
    assert.equal(missing.code, 2);
    assert.match(missing.err, /data key not found/);

    const wrong = localDir(t, { url: s.url, key: 'the-machine-api-key-is-not-a-data-key-0123456789' });
    const r = await run(['--local-dir', wrong]);
    assert.match(r.err, /does not hold a data key/);
    assert.ok(!r.err.includes('the-machine-api-key'), 'what the file holds is not echoed');
    assert.equal(s.seen.length, 0);
});

test('the server address must be https, unless it is this computer; nothing else may be in it', async (t) => {
    const refused = async (url, why) => {
        const r = await run(['--local-dir', localDir(t, { url })]);
        assert.equal(r.code, 2, url);
        assert.match(r.err, why);
    };
    await refused('http://ztrader.example.com', /must be https/);
    await refused('http://10.0.0.5:6500', /must be https/);
    await refused('ftp://ztrader.example.com', /an address like https/);
    await refused('https://user:secret@ztrader.example.com', /the address of the server alone/);
    await refused('https://ztrader.example.com/api?x=1', /the address of the server alone/);
    const none = await run(['--local-dir', localDir(t, {})]);
    assert.match(none.err, /server address not found/);
});

test('a refusal of the server stops the pull and is said in its words, without the key', async (t) => {
    const s = await stub(t);
    const other = `zt_data_${'Zz99Yy88'.repeat(5)}abc`;
    const dir = localDir(t, { url: s.url, key: other });
    const out = path.join(dir, 'pulled');
    const r = await run(['--local-dir', dir, '--out', out]);
    assert.equal(r.code, 2);
    assert.match(r.err, /\/api\/research\/trades\/export: the server answered 401: Invalid data key/);
    assert.ok(!r.err.includes(other));
    assert.equal(s.seen.length, 1, 'it does not go on to the other routes');
    assert.equal(fs.existsSync(path.join(out, 'manifest.json')), false);
});

test('a redirect is not followed: the key goes to the one host in server-url', async (t) => {
    const elsewhere = await stub(t);
    const s = await stub(t, {
        '/api/research/trades/export': (_q, res) => {
            res.writeHead(302, { Location: `${elsewhere.url}/api/research/trades/export` });
            res.end();
        },
    });
    const r = await run(['--local-dir', localDir(t, { url: s.url })]);
    assert.equal(r.code, 2);
    assert.match(r.err, /answered with a redirect \(302\): not followed/);
    assert.equal(elsewhere.seen.length, 0, 'the other host never saw the key');
});

test('without a range it pulls the last 7 days; a range the wrong way round is refused', async (t) => {
    const s = await stub(t);
    const dir = localDir(t, { url: s.url });
    const r = await run(['--local-dir', dir, '--out', path.join(dir, 'pulled')]);
    assert.equal(r.code, 0, r.err);
    const q = s.seen[0].query;
    assert.equal(Number(q.to) - Number(q.from), 8 * 86_400_000, 'seven days back and today, as whole UTC days');
    assert.equal(q.symbol, undefined);
    assert.equal(s.seen.filter((x) => x.path === '/api/research/why-no-trade').length, 8);
    assert.ok(!s.seen.some((x) => x.path.startsWith('/api/research/archive')), 'the archive only when asked for');
    const bad = await run(['--local-dir', dir, '--from', '2026-12-05', '--to', '2026-12-01']);
    assert.match(bad.err, /--to is before --from/);
    assert.match((await run(['--local-dir', dir, '--from', 'yesterday'])).err, /--from must be a day like/);
});
