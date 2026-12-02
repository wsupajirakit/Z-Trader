/**
 * The round archive keeps itself in bounds.
 *
 * Every analysis round is written as one JSON file under GOLD_ARCHIVE_DIR/<mode>/. With the loop on
 * that is about 200 MB a day, and nothing ever removed a file: on a server that is a full disk
 * within weeks, and a full disk is also where the cTrader token store and the settings live.
 *
 *  - a round older than GOLD_ARCHIVE_GZIP_AFTER_DAYS (1) is gzipped in place and stays readable
 *    under its public name; one older than GOLD_ARCHIVE_KEEP_DAYS (30) is deleted; 0 = never
 *  - a blank setting is the default, not "off" (compose passes empty values)
 *  - only regular files named as save() names a round, directly in the four mode folders, are
 *    touched: nothing else in or next to the archive
 *  - it runs in small asynchronous batches, two minutes after start-up and once a day, and logs
 *    one summary line
 *
 * Uses dist/ and temp directories: npm run build:api && node --test test/archive-housekeeping.test.js
 */
const { test, after } = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('crypto');
const fs = require('fs');
const os = require('os');
const path = require('path');
const zlib = require('zlib');

const DIST = path.join(__dirname, '..', 'dist');
const { GoldArchiveService, roundFileTime } = require(path.join(DIST, 'gold/records/gold-archive.service'));

const DAY = 86_400_000;
const NOW = Date.parse('2026-12-02T12:00:00.000Z');

const dirs = [];
after(() => {
    for (const d of dirs) fs.rmSync(d, { recursive: true, force: true });
});
const tempDir = () => {
    const d = fs.mkdtempSync(path.join(os.tmpdir(), 'zt-archive-'));
    dirs.push(d);
    return d;
};

function archive(env = {}) {
    const dir = tempDir();
    const cfg = { GOLD_ARCHIVE_DIR: dir, ...env };
    const svc = new GoldArchiveService({ get: (k, d) => (cfg[k] !== undefined ? cfg[k] : d) });
    const lines = [];
    const say = (level) => (m) => lines.push(`${level} ${String(m)}`);
    svc.logger = { log: say('log'), warn: say('warn'), error: say('error'), debug: say('debug') };
    return { svc, dir, lines };
}

/** the stamp save() puts in a file name: Bangkok local time */
const stamp = (ms) =>
    new Date(ms).toLocaleString('sv-SE', { timeZone: 'Asia/Bangkok' }).replace(/[-:]/g, '').replace(' ', '_');
/** the name of a round written `days` ago */
const round = (days, mode, gz = false) => `${stamp(NOW - days * DAY)}_${mode}.json${gz ? '.gz' : ''}`;
const body = (outcome = 'NO_TRADE: no setup') =>
    JSON.stringify({ generated_utc: '2026-11-30T05:00:00.000Z', mode: 'swing', outcome, series_tail: { m5: [1, 2, 3] } }, null, 1);

function put(dir, rel, content = body()) {
    const full = path.join(dir, rel);
    fs.mkdirSync(path.dirname(full), { recursive: true });
    fs.writeFileSync(full, rel.endsWith('.gz') ? zlib.gzipSync(content) : content);
    return full;
}

/** every file and link under `dir`, with its content: what must be identical before and after */
function snapshot(dir, base = dir, out = {}) {
    for (const name of fs.readdirSync(dir).sort()) {
        const full = path.join(dir, name);
        const st = fs.lstatSync(full);
        const rel = path.relative(base, full);
        if (st.isSymbolicLink()) out[rel] = `link -> ${fs.readlinkSync(full)}`;
        else if (st.isDirectory()) {
            out[`${rel}/`] = 'dir';
            snapshot(full, base, out);
        } else out[rel] = crypto.createHash('sha1').update(fs.readFileSync(full)).digest('hex').slice(0, 12);
    }
    return out;
}
const names = (dir, mode) => fs.readdirSync(path.join(dir, mode)).sort();

test('defaults: older than a day is gzipped in place, older than 30 days is deleted, today is left alone', async () => {
    const a = archive();
    const fresh = round(0.5, 'swing');
    const yesterday = round(2, 'swing');
    const almost = round(29.9, 'swing');
    const packedAlready = round(29.8, 'swing', true);
    put(a.dir, `swing/${fresh}`);
    put(a.dir, `swing/${yesterday}`, body('ORDER: SELL_LIMIT "quoted"'));
    put(a.dir, `swing/${almost}`);
    put(a.dir, `swing/${packedAlready}`);
    put(a.dir, `swing/${round(30.1, 'swing')}`);
    put(a.dir, `swing/${round(31, 'swing', true)}`);
    put(a.dir, `scalp/${round(400, 'scalp')}`);
    put(a.dir, `intraday/${round(3, 'intraday')}`);
    put(a.dir, `position/${round(0.1, 'position')}`);
    // the round's own time on the file, to see that the gzip keeps it
    const mtime = new Date(NOW - 2 * DAY);
    fs.utimesSync(path.join(a.dir, 'swing', yesterday), mtime, mtime);

    const r = await a.svc.housekeep(NOW);
    assert.deepEqual(
        { gzipped: r.gzipped, deleted: r.deleted, failed: r.failed, kept: r.kept, gzipAfterDays: r.gzipAfterDays, keepDays: r.keepDays },
        { gzipped: 3, deleted: 3, failed: 0, kept: 3, gzipAfterDays: 1, keepDays: 30 },
    );
    assert.deepEqual(names(a.dir, 'swing'), [`${almost}.gz`, packedAlready, `${yesterday}.gz`, fresh].sort());
    assert.deepEqual(names(a.dir, 'scalp'), []);
    assert.deepEqual(names(a.dir, 'intraday'), [`${round(3, 'intraday')}.gz`]);
    assert.deepEqual(names(a.dir, 'position'), [round(0.1, 'position')]);

    // the gzip holds exactly the round, under the round's own time, and no temp file is left
    const gz = path.join(a.dir, 'swing', `${yesterday}.gz`);
    assert.equal(zlib.gunzipSync(fs.readFileSync(gz)).toString('utf8'), body('ORDER: SELL_LIMIT "quoted"'));
    assert.equal(fs.statSync(gz).mtime.getTime(), mtime.getTime());
    assert.ok(r.bytesBefore > 0 && r.bytesAfter > 0);

    // and the archive still serves it under the name orders link to
    const read = await a.svc.read(`swing/${yesterday}`);
    assert.equal(read.outcome, 'ORDER: SELL_LIMIT "quoted"');
    const listed = await a.svc.list('swing');
    assert.deepEqual(listed.map((x) => x.file), [fresh, yesterday, packedAlready.slice(0, -3), almost].map((f) => `swing/${f}`));
    assert.equal(listed[1].outcome, 'ORDER: SELL_LIMIT "quoted"');
    assert.equal(listed[1].mtime, mtime.toISOString());

    // a second run finds nothing to do
    const again = await a.svc.housekeep(NOW);
    assert.deepEqual([again.gzipped, again.deleted, again.failed, again.kept], [0, 0, 0, 6]);
});

test('one summary line per run, with what was done and under which settings', async () => {
    const a = archive();
    put(a.dir, `swing/${round(2, 'swing')}`);
    put(a.dir, `swing/${round(3, 'swing')}`);
    put(a.dir, `swing/${round(40, 'swing')}`);
    put(a.dir, `scalp/${round(0, 'scalp')}`);
    await a.svc.housekeep(NOW);
    assert.equal(a.lines.length, 1, a.lines.join('\n'));
    assert.match(
        a.lines[0],
        /^log archive housekeeping: 2 gzipped \(0\.0 MB to 0\.0 MB\), 1 deleted, 0 failed, 1 left as they are; gzip after 1 day, delete after 30 days; \d+\.\d s$/,
    );
    assert.ok(!a.lines[0].includes(a.dir), 'no absolute path in the log');

    const off = archive({ GOLD_ARCHIVE_GZIP_AFTER_DAYS: '0', GOLD_ARCHIVE_KEEP_DAYS: '0' });
    put(off.dir, `swing/${round(400, 'swing')}`);
    const r = await off.svc.housekeep(NOW);
    assert.deepEqual([r.gzipped, r.deleted, r.kept], [0, 0, 0]);
    assert.deepEqual(names(off.dir, 'swing'), [round(400, 'swing')]);
    assert.match(off.lines[0], /0 gzipped .* 0 deleted, 0 failed, 0 left as they are; gzip never, delete never;/);
    assert.equal(off.lines.length, 1);
});

test('the settings: blank is the default (not off), 0 is never, a mistyped keep deletes nothing', async () => {
    const run = async (env) => {
        const a = archive(env);
        put(a.dir, `swing/${round(0.6, 'swing')}`);
        put(a.dir, `swing/${round(5, 'swing')}`);
        put(a.dir, `swing/${round(10, 'swing')}`);
        put(a.dir, `swing/${round(45, 'swing')}`);
        put(a.dir, `swing/${round(100, 'swing')}`);
        const r = await a.svc.housekeep(NOW);
        return { counts: [r.gzipped, r.deleted, r.kept], days: [r.gzipAfterDays, r.keepDays], warned: a.lines.filter((l) => l.startsWith('warn ')) };
    };
    // unset, and the empty values a compose file passes for unset variables
    for (const env of [{}, { GOLD_ARCHIVE_GZIP_AFTER_DAYS: '', GOLD_ARCHIVE_KEEP_DAYS: '' }, { GOLD_ARCHIVE_GZIP_AFTER_DAYS: '  ', GOLD_ARCHIVE_KEEP_DAYS: ' ' }]) {
        const r = await run(env);
        assert.deepEqual(r.days, [1, 30], JSON.stringify(env));
        assert.deepEqual(r.counts, [2, 2, 1], JSON.stringify(env));
        assert.deepEqual(r.warned, []);
    }
    // keep for ever: still gzipped
    assert.deepEqual((await run({ GOLD_ARCHIVE_KEEP_DAYS: '0' })).counts, [4, 0, 1]);
    // never gzip: still deleted
    assert.deepEqual((await run({ GOLD_ARCHIVE_GZIP_AFTER_DAYS: '0' })).counts, [0, 2, 3]);
    assert.deepEqual((await run({ GOLD_ARCHIVE_GZIP_AFTER_DAYS: 'off' })).counts, [0, 2, 3]);
    // other numbers of days, fractions included
    assert.deepEqual((await run({ GOLD_ARCHIVE_GZIP_AFTER_DAYS: '7', GOLD_ARCHIVE_KEEP_DAYS: '60' })).counts, [2, 1, 2]);
    assert.deepEqual((await run({ GOLD_ARCHIVE_GZIP_AFTER_DAYS: '0.5', GOLD_ARCHIVE_KEEP_DAYS: '7' })).counts, [2, 3, 0]);
    // keep shorter than the gzip age: what is past keeping is deleted, not gzipped first
    assert.deepEqual((await run({ GOLD_ARCHIVE_GZIP_AFTER_DAYS: '20', GOLD_ARCHIVE_KEEP_DAYS: '3' })).counts, [0, 4, 1]);

    // "9O" for 90: nothing is deleted on a guess; the gzip (which loses nothing) falls back to its default
    const typo = await run({ GOLD_ARCHIVE_KEEP_DAYS: '9O', GOLD_ARCHIVE_GZIP_AFTER_DAYS: '-1' });
    assert.deepEqual(typo.days, [1, 0]);
    assert.deepEqual(typo.counts, [4, 0, 1]);
    assert.equal(typo.warned.length, 2);
    assert.ok(typo.warned.some((l) => /GOLD_ARCHIVE_KEEP_DAYS="9o" is not a number of days: nothing is done for it/.test(l)));
    assert.ok(typo.warned.some((l) => /GOLD_ARCHIVE_GZIP_AFTER_DAYS="-1" is not a number of days: using 1/.test(l)));
});

test('nothing but round files in the mode folders is ever touched', async () => {
    const a = archive();
    const outside = tempDir();
    const OLD = '20200101_000000';
    put(outside, `${OLD}_position.json`);
    put(outside, 'target.json');

    // next to the mode folders, and in folders that are not modes
    put(a.dir, 'notes.txt', 'keep me');
    put(a.dir, `${OLD}_swing.json`);
    put(a.dir, `other/${OLD}_other.json`);
    put(a.dir, `swings/${OLD}_swing.json`);
    // inside a mode folder, but not named as save() names a round of that mode
    put(a.dir, 'swing/README.md', 'keep me');
    put(a.dir, `swing/${OLD}_swing.json.bak`);
    put(a.dir, `swing/${OLD}_swing.json.gz.tmp`);
    put(a.dir, `swing/${OLD}_swing.jsonl`);
    put(a.dir, `swing/${OLD}_scalp.json`);
    put(a.dir, `swing/${OLD}_swing_EURUSD.json`);
    put(a.dir, `swing/copy of ${OLD}_swing.json`);
    put(a.dir, `swing/2020010_000000_swing.json`);
    put(a.dir, 'swing/20201340_256199_swing.json'); // digits, but not a time
    put(a.dir, 'swing/20200230_000000_swing.json'); // 30 February
    // deeper than the mode folder
    put(a.dir, `swing/2020/${OLD}_swing.json`);
    // named like a round, but a folder and a link
    fs.mkdirSync(path.join(a.dir, 'swing', '20200102_000000_swing.json'));
    fs.symlinkSync(path.join(outside, 'target.json'), path.join(a.dir, 'swing', '20200103_000000_swing.json'));
    // a mode folder that is a link to somewhere else
    fs.symlinkSync(outside, path.join(a.dir, 'position'));

    const before = { inside: snapshot(a.dir), outside: snapshot(outside) };
    const r = await a.svc.housekeep(NOW);
    assert.deepEqual({ inside: snapshot(a.dir), outside: snapshot(outside) }, before);
    assert.deepEqual([r.gzipped, r.deleted, r.failed], [0, 0, 0]);

    // with real rounds among them, only those go
    put(a.dir, `swing/${OLD}_swing.json`);
    put(a.dir, `swing/${round(3, 'swing')}`);
    const r2 = await a.svc.housekeep(NOW);
    assert.deepEqual([r2.gzipped, r2.deleted, r2.failed], [1, 1, 0]);
    const expected = { ...before.inside, [`swing/${round(3, 'swing')}.gz`]: null };
    const afterwards = snapshot(a.dir);
    assert.deepEqual(Object.keys(afterwards).sort(), Object.keys(expected).sort());
    for (const [k, v] of Object.entries(before.inside)) assert.equal(afterwards[k], v, k);
    assert.deepEqual(snapshot(outside), before.outside);
});

test("a round's age is the time in its name (Bangkok), the name save() gives it", async () => {
    assert.equal(roundFileTime('20261202_190000_swing.json', 'swing'), Date.parse('2026-12-02T12:00:00Z'));
    assert.equal(roundFileTime('20261202_190000_swing.json.gz', 'swing'), Date.parse('2026-12-02T12:00:00Z'));
    assert.equal(roundFileTime('20270101_003000_scalp.json', 'scalp'), Date.parse('2026-12-31T17:30:00Z'));
    assert.equal(roundFileTime('20261202_190000_swing.json', 'scalp'), null);
    assert.equal(roundFileTime('20261202_190000_swing.json.tmp', 'swing'), null);
    assert.equal(roundFileTime('20261302_190000_swing.json', 'swing'), null);

    // what save() writes is what housekeeping recognises
    const a = archive();
    for (const mode of ['scalp', 'intraday', 'swing', 'position']) {
        const file = a.svc.save(mode, { outcome: 'NO_TRADE' });
        const at = roundFileTime(path.basename(file), mode);
        assert.ok(at !== null && Math.abs(at - Date.now()) < 5000, `${path.basename(file)} -> ${at}`);
        assert.equal(path.basename(path.dirname(file)), mode);
    }

    // not the mtime: a restored backup has fresh mtimes, a touched file an old one
    const b = archive();
    const oldName = put(b.dir, `swing/${round(90, 'swing')}`);
    const newName = put(b.dir, `swing/${round(0.2, 'swing')}`);
    fs.utimesSync(oldName, new Date(NOW), new Date(NOW));
    fs.utimesSync(newName, new Date(NOW - 400 * DAY), new Date(NOW - 400 * DAY));
    await b.svc.housekeep(NOW);
    assert.deepEqual(names(b.dir, 'swing'), [round(0.2, 'swing')]);
});

test('a plain file next to its gzip (a run that was cut short) ends as one gzip of the plain file', async () => {
    const a = archive();
    const name = round(4, 'swing');
    put(a.dir, `swing/${name}`, body('the plain file is the round'));
    put(a.dir, `swing/${name}.gz`, 'half-written');
    const r = await a.svc.housekeep(NOW);
    assert.equal(r.gzipped, 1);
    assert.deepEqual(names(a.dir, 'swing'), [`${name}.gz`]);
    assert.equal((await a.svc.read(`swing/${name}`)).outcome, 'the plain file is the round');
});

test('a file that cannot be handled is counted, named without its folder path, and the rest is still done', { skip: process.getuid?.() === 0 }, async () => {
    const a = archive();
    const locked = put(a.dir, `swing/${round(5, 'swing')}`);
    put(a.dir, `swing/${round(4, 'swing')}`);
    put(a.dir, `swing/${round(50, 'swing')}`);
    fs.chmodSync(locked, 0o000);
    try {
        const r = await a.svc.housekeep(NOW);
        assert.deepEqual([r.gzipped, r.deleted, r.failed], [1, 1, 1]);
    } finally {
        fs.chmodSync(locked, 0o600);
    }
    assert.deepEqual(names(a.dir, 'swing'), [round(5, 'swing'), `${round(4, 'swing')}.gz`].sort());
    const warned = a.lines.filter((l) => l.startsWith('warn '));
    assert.deepEqual(warned, [`warn archive housekeeping: swing/${round(5, 'swing')}: EACCES`]);
    assert.match(a.lines.at(-1), /1 gzipped .* 1 deleted, 1 failed/);
});

test('it works through a large backlog in batches: other work keeps running meanwhile', async () => {
    const a = archive();
    // 240 rounds of about 300 kB, like the real ones: several seconds of work if done in one go
    const bars = Array.from({ length: 6000 }, (_, i) => ({ ts: 1_780_000_000 + i * 300, open: 4000 + (i % 97) * 0.13, close: 4000 + (i % 89) * 0.17 }));
    const big = JSON.stringify({ outcome: 'NO_TRADE', series_tail: { m5: bars } }, null, 1);
    for (let i = 0; i < 240; i++) put(a.dir, `scalp/${stamp(NOW - 5 * DAY - i * 60_000)}_scalp.json`, big);

    let ticks = 0;
    let longestGap = 0;
    let last = Date.now();
    const heartbeat = setInterval(() => {
        const t = Date.now();
        longestGap = Math.max(longestGap, t - last);
        last = t;
        ticks++;
    }, 5);
    // the pauses between batches are timers: count them
    const realSetTimeout = globalThis.setTimeout;
    let pauses = 0;
    globalThis.setTimeout = (fn, ms, ...rest) => {
        if (ms > 0) pauses++;
        return realSetTimeout(fn, ms, ...rest);
    };
    let r;
    const t0 = Date.now();
    try {
        const running = a.svc.housekeep(NOW);
        assert.equal(a.svc.housekeep(NOW), running, 'a second call joins the run in progress');
        r = await running;
    } finally {
        globalThis.setTimeout = realSetTimeout;
        clearInterval(heartbeat);
    }
    const took = Date.now() - t0;
    assert.equal(r.gzipped, 240);
    assert.equal(r.failed, 0);
    assert.ok(r.bytesAfter < r.bytesBefore / 3, `${r.bytesBefore} -> ${r.bytesAfter}`);
    assert.equal(names(a.dir, 'scalp').filter((n) => n.endsWith('.json.gz')).length, 240);
    // a pause after every 20 files, and the event loop ran the whole time
    assert.equal(pauses, 240 / 20);
    assert.ok(ticks >= 30, `the event loop ran ${ticks} times in ${took} ms`);
    assert.ok(longestGap < 500, `the event loop was held for ${longestGap} ms`);
    // a new run can start once this one is over
    assert.notEqual(a.svc.housekeep(NOW), null);
});

test('it runs two minutes after start-up and then once a day, and not after shutdown', async (t) => {
    t.mock.timers.enable({ apis: ['setTimeout', 'setInterval'] });
    const a = archive();
    let runs = 0;
    a.svc.housekeep = async () => {
        runs++;
    };
    a.svc.onModuleInit();
    t.mock.timers.tick(119_000);
    assert.equal(runs, 0);
    t.mock.timers.tick(1_000);
    assert.equal(runs, 1);
    t.mock.timers.tick(DAY);
    assert.equal(runs, 2);
    t.mock.timers.tick(3 * DAY);
    assert.equal(runs, 5);
    a.svc.onModuleDestroy();
    t.mock.timers.tick(10 * DAY);
    assert.equal(runs, 5);
});

test('an archive folder that does not exist yet is not an error', async () => {
    const a = archive();
    fs.rmSync(a.dir, { recursive: true });
    const r = await a.svc.housekeep(NOW);
    assert.deepEqual([r.gzipped, r.deleted, r.failed, r.kept], [0, 0, 0, 0]);
    assert.equal(a.lines.filter((l) => !l.startsWith('log ')).length, 0);
});
