import { Injectable, Logger, NotFoundException, OnModuleDestroy, OnModuleInit } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import * as fs from 'fs';
import * as path from 'path';
import { promisify } from 'util';
import * as zlib from 'zlib';
import { GoldMode } from '../data/gold-data.service';
import { errorMessage } from '../../common/utils/errors';
import { DomainError } from '../domain/domain-error';

const fsp = fs.promises;
/** off the event loop (libuv's thread pool), unlike gzipSync */
const gzip = promisify(zlib.gzip);

/**
 * Old rounds may be gzip-compressed in place (<name>.json.gz) to save disk. They keep their public
 * name <name>.json — the one orders link to — and are read transparently.
 */
const GZ = '.gz';

/** the folders save() writes to: housekeeping looks nowhere else */
const MODE_FOLDERS: readonly GoldMode[] = ['scalp', 'intraday', 'swing', 'position'];
/** <YYYYMMDD>_<HHMMSS>_<mode>.json as save() names a round, plain or gzipped: the only files housekeeping touches */
const ROUND_FILE = /^(\d{4})(\d{2})(\d{2})_(\d{2})(\d{2})(\d{2})_([a-z]+)\.json(\.gz)?$/;
/** the stamp in a round's name is Bangkok local time (UTC+7, no daylight saving) */
const BANGKOK_OFFSET_MS = 7 * 3_600_000;
const DAY_MS = 86_400_000;
const GZIP_AFTER_DAYS_DEFAULT = 1;
const KEEP_DAYS_DEFAULT = 30;
const HOUSEKEEPING_FIRST_RUN_MS = 2 * 60_000;
const HOUSEKEEPING_EVERY_MS = DAY_MS;
/** files handled, and names looked at, between two pauses that let other work run */
const HOUSEKEEPING_BATCH = 20;
const HOUSEKEEPING_SCAN_BATCH = 2000;
const HOUSEKEEPING_PAUSE_MS = 20;

const pause = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

/** when the round named `name` was written (epoch ms), or null when `name` is not a round file of `mode` */
export function roundFileTime(name: string, mode: string): number | null {
    const m = ROUND_FILE.exec(name);
    if (!m || m[7] !== mode) return null;
    const [y, mo, d, h, mi, sec] = m.slice(1, 7).map(Number);
    const local = new Date(Date.UTC(y, mo - 1, d, h, mi, sec));
    // 20261340_256199 is not a time: Date would roll it over into one
    const real =
        local.getUTCFullYear() === y &&
        local.getUTCMonth() === mo - 1 &&
        local.getUTCDate() === d &&
        local.getUTCHours() === h &&
        local.getUTCMinutes() === mi &&
        local.getUTCSeconds() === sec;
    return real ? local.getTime() - BANGKOK_OFFSET_MS : null;
}

export interface ArchiveHousekeeping {
    gzipped: number;
    deleted: number;
    failed: number;
    /** round files left as they are */
    kept: number;
    /** size of the gzipped files before and after */
    bytesBefore: number;
    bytesAfter: number;
    /** days after which a round is gzipped / deleted in this run; 0 = never */
    gzipAfterDays: number;
    keepDays: number;
}

/**
 * Keeps a JSON history of every gold round under ./archive/<mode>/ —
 * filename carries Bangkok local time, payload carries both UTC and Bangkok.
 * e.g. archive/swing/20260804_091530_swing.json
 *
 * With the loop on that is about 200 MB a day, so the archive also keeps itself in bounds: two
 * minutes after start-up and once a day, rounds older than GOLD_ARCHIVE_GZIP_AFTER_DAYS (1) are
 * gzipped in place and rounds older than GOLD_ARCHIVE_KEEP_DAYS (30) are deleted (`housekeep`).
 */
@Injectable()
export class GoldArchiveService implements OnModuleInit, OnModuleDestroy {
    private readonly logger = new Logger(GoldArchiveService.name);
    private housekeepingFirst?: NodeJS.Timeout;
    private housekeepingTimer?: NodeJS.Timeout;
    private housekeepingRun: Promise<ArchiveHousekeeping> | null = null;

    constructor(private configService: ConfigService) {}

    onModuleInit() {
        this.housekeepingFirst = setTimeout(() => void this.housekeep(), HOUSEKEEPING_FIRST_RUN_MS);
        this.housekeepingTimer = setInterval(() => void this.housekeep(), HOUSEKEEPING_EVERY_MS);
        this.housekeepingFirst.unref();
        this.housekeepingTimer.unref();
    }

    onModuleDestroy() {
        if (this.housekeepingFirst) clearTimeout(this.housekeepingFirst);
        if (this.housekeepingTimer) clearInterval(this.housekeepingTimer);
    }

    private baseDir(): string {
        return path.resolve(this.configService.get<string>('GOLD_ARCHIVE_DIR', './archive'));
    }

    save(mode: GoldMode, payload: Record<string, any>): string | null {
        try {
            const now = new Date();
            const bkk = now.toLocaleString('sv-SE', { timeZone: 'Asia/Bangkok' }); // "YYYY-MM-DD HH:mm:ss"
            const stamp = bkk.replace(/[-:]/g, '').replace(' ', '_');
            const dir = path.join(this.baseDir(), mode);
            fs.mkdirSync(dir, { recursive: true });
            const file = path.join(dir, `${stamp}_${mode}.json`);
            fs.writeFileSync(
                file,
                JSON.stringify(
                    {
                        generated_utc: now.toISOString(),
                        generated_bangkok: bkk,
                        mode,
                        ...payload,
                    },
                    null,
                    1,
                ),
            );
            this.logger.log(`archived ${path.relative(process.cwd(), file)}`);
            return file;
        } catch (e) {
            this.logger.error(`archive save failed: ${errorMessage(e)}`);
            return null;
        }
    }

    /**
     * Newest first. Filenames start with a timestamp, so the names alone give the order: only the
     * top `limit` files are stat'ed and peeked, however many rounds the archive holds.
     */
    async list(
        mode?: GoldMode,
        limit = 50,
    ): Promise<Array<{ file: string; mode: string; size: number; mtime: string; outcome: string }>> {
        const base = this.baseDir();
        const modes = mode ? [mode] : await this.readdirOrEmpty(base);
        const names: string[] = [];
        for (const m of modes) {
            for (const f of await this.readdirOrEmpty(path.join(base, m))) {
                if (f.endsWith('.json')) names.push(`${m}/${f}`);
                else if (f.endsWith(`.json${GZ}`)) names.push(`${m}/${f.slice(0, -GZ.length)}`);
            }
        }
        const unique = [...new Set(names)].sort((a, b) => b.localeCompare(a));
        const rows = await Promise.all(
            unique.slice(0, Math.max(0, limit)).map(async (rel) => {
                try {
                    const full = await this.existing(path.join(base, rel));
                    if (!full) return null;
                    const st = await fsp.stat(full);
                    if (!st.isFile()) return null;
                    return {
                        file: rel,
                        mode: rel.slice(0, rel.indexOf('/')),
                        size: st.size,
                        mtime: st.mtime.toISOString(),
                        outcome: await this.peekOutcome(full),
                    };
                } catch {
                    return null; // removed between readdir and stat
                }
            }),
        );
        return rows.filter((r): r is NonNullable<typeof r> => r !== null);
    }

    /** a missing (or non-directory) path lists as empty */
    private async readdirOrEmpty(dir: string): Promise<string[]> {
        try {
            return await fsp.readdir(dir);
        } catch {
            return [];
        }
    }

    /** the plain file, else its .gz twin, else null */
    private async existing(full: string): Promise<string | null> {
        for (const f of [full, full + GZ]) {
            try {
                await fsp.access(f);
                return f;
            } catch {
                /* try the next */
            }
        }
        return null;
    }

    /** text of an archive file, plain or gzip (ENOENT when neither exists) */
    private async readText(abs: string): Promise<string> {
        try {
            return await fsp.readFile(abs, 'utf8');
        } catch (e) {
            if ((e as NodeJS.ErrnoException).code !== 'ENOENT') throw e;
            return zlib.gunzipSync(await fsp.readFile(abs + GZ)).toString('utf8');
        }
    }

    /** อ่านแค่หัวไฟล์เพื่อดึง outcome (ไฟล์เต็มใหญ่หลายร้อย KB) */
    private async peekOutcome(full: string): Promise<string> {
        if (full.endsWith(GZ)) {
            try {
                const head = zlib
                    .gunzipSync(await fsp.readFile(full))
                    .subarray(0, 2048)
                    .toString('utf8');
                const m = head.match(/"outcome":\s*"((?:[^"\\]|\\.)*)"/);
                return m ? m[1].replace(/\\"/g, '"') : '?';
            } catch {
                return '?';
            }
        }
        let fh: fs.promises.FileHandle | undefined;
        try {
            fh = await fsp.open(full, 'r');
            const buf = Buffer.alloc(2048);
            const { bytesRead } = await fh.read(buf, 0, 2048, 0);
            const m = buf
                .subarray(0, bytesRead)
                .toString('utf8')
                .match(/"outcome":\s*"((?:[^"\\]|\\.)*)"/);
            return m ? m[1].replace(/\\"/g, '"') : '?';
        } catch {
            return '?';
        } finally {
            await fh?.close().catch(() => undefined);
        }
    }

    /**
     * Days from a setting. Unset or blank is the default, never "off": a compose file that passes an
     * empty value must not switch the housekeeping off. `0` (or `off`) is the way to say never.
     * A value that is not a number of days gives `whenInvalid`.
     */
    private days(key: string, dflt: number, whenInvalid: number): number {
        const raw = String(this.configService.get<string>(key) ?? '')
            .trim()
            .toLowerCase();
        if (raw === '') return dflt;
        if (raw === 'off') return 0;
        const n = Number(raw);
        if (Number.isFinite(n) && n >= 0) return n;
        const instead = whenInvalid === 0 ? 'nothing is done for it' : `using ${whenInvalid}`;
        this.logger.warn(`${key}="${raw}" is not a number of days: ${instead}`);
        return whenInvalid;
    }

    /**
     * Gzips rounds older than GOLD_ARCHIVE_GZIP_AFTER_DAYS and deletes rounds older than
     * GOLD_ARCHIVE_KEEP_DAYS (0 = keep for ever). A round's age is the time in its file name, not the
     * file's mtime, which a restored backup resets.
     *
     * It touches only regular files named as save() names a round, directly inside the four mode
     * folders, and those folders only when they are real directories. Everything is asynchronous
     * and it pauses between small batches, so the bot's rounds are never held up. One summary line
     * is logged. Never throws; a second call while one runs gets the same run.
     */
    housekeep(now = Date.now()): Promise<ArchiveHousekeeping> {
        this.housekeepingRun ??= this.runHousekeeping(now).finally(() => {
            this.housekeepingRun = null;
        });
        return this.housekeepingRun;
    }

    private async runHousekeeping(now: number): Promise<ArchiveHousekeeping> {
        const started = Date.now();
        const r: ArchiveHousekeeping = {
            gzipped: 0,
            deleted: 0,
            failed: 0,
            kept: 0,
            bytesBefore: 0,
            bytesAfter: 0,
            gzipAfterDays: this.days('GOLD_ARCHIVE_GZIP_AFTER_DAYS', GZIP_AFTER_DAYS_DEFAULT, GZIP_AFTER_DAYS_DEFAULT),
            // a mistyped number of days must not delete anything
            keepDays: this.days('GOLD_ARCHIVE_KEEP_DAYS', KEEP_DAYS_DEFAULT, 0),
        };
        try {
            if (r.gzipAfterDays > 0 || r.keepDays > 0) await this.sweep(now, r);
        } catch (e) {
            r.failed++;
            this.logger.error(`archive housekeeping stopped: ${errorMessage(e)}`);
        }
        const mb = (bytes: number) => `${(bytes / 1_048_576).toFixed(1)} MB`;
        const days = (n: number) => (n > 0 ? `after ${n} ${n === 1 ? 'day' : 'days'}` : 'never');
        this.logger.log(
            `archive housekeeping: ${r.gzipped} gzipped (${mb(r.bytesBefore)} to ${mb(r.bytesAfter)}), ` +
                `${r.deleted} deleted, ${r.failed} failed, ${r.kept} left as they are; ` +
                `gzip ${days(r.gzipAfterDays)}, delete ${days(r.keepDays)}; ${((Date.now() - started) / 1000).toFixed(1)} s`,
        );
        return r;
    }

    private async sweep(now: number, r: ArchiveHousekeeping) {
        const base = this.baseDir();
        let handled = 0;
        let scanned = 0;
        for (const mode of MODE_FOLDERS) {
            const dir = path.join(base, mode);
            // lstat: a link in place of a mode folder is not followed
            const folder = await fsp.lstat(dir).catch(() => null);
            if (!folder?.isDirectory()) continue;
            // names begin with the time, so this is oldest first
            for (const name of (await this.readdirOrEmpty(dir)).sort()) {
                if (++scanned % HOUSEKEEPING_SCAN_BATCH === 0) await pause(0);
                const at = roundFileTime(name, mode);
                if (at === null) continue; // not a round of this mode: not ours to touch
                const age = now - at;
                const remove = r.keepDays > 0 && age > r.keepDays * DAY_MS;
                const pack = !remove && r.gzipAfterDays > 0 && !name.endsWith(GZ) && age > r.gzipAfterDays * DAY_MS;
                if (!remove && !pack) {
                    r.kept++;
                    continue;
                }
                const full = path.join(dir, name);
                try {
                    const st = await fsp.lstat(full);
                    if (!st.isFile()) {
                        r.kept++; // a folder or a link that happens to carry a round's name
                    } else if (remove) {
                        await fsp.unlink(full);
                        r.deleted++;
                    } else {
                        await this.gzipInPlace(full, st, r);
                        r.gzipped++;
                    }
                } catch (e) {
                    const code = (e as NodeJS.ErrnoException).code;
                    // gone in the meantime (removed by hand) is not a failure
                    if (code === 'ENOENT') continue;
                    r.failed++;
                    if (r.failed <= 3)
                        this.logger.warn(`archive housekeeping: ${mode}/${name}: ${code ?? errorMessage(e)}`);
                }
                if (++handled % HOUSEKEEPING_BATCH === 0) await pause(HOUSEKEEPING_PAUSE_MS);
            }
        }
    }

    /**
     * <name>.json becomes <name>.json.gz: written under a temporary name, renamed, and only then is
     * the plain file removed, so a crash at any point leaves the round readable. The gzip keeps the
     * round's mtime (list() shows it).
     */
    private async gzipInPlace(full: string, st: fs.Stats, r: ArchiveHousekeeping) {
        const target = full + GZ;
        const tmp = `${target}.tmp`;
        try {
            const raw = await fsp.readFile(full);
            const packed = await gzip(raw);
            await fsp.writeFile(tmp, packed);
            await fsp.utimes(tmp, st.atime, st.mtime);
            await fsp.rename(tmp, target);
            r.bytesBefore += raw.length;
            r.bytesAfter += packed.length;
        } catch (e) {
            await fsp.rm(tmp, { force: true }).catch(() => undefined);
            throw e;
        }
        await fsp.unlink(full);
    }

    /**
     * @param full true = ทั้งไฟล์รวมแท่งย้อนหลัง · false = สรุปอ่านง่าย (ตัด series_tail)
     * A missing file is a 404 with a generic message: the absolute path must not reach the caller.
     */
    async read(relFile: string, includeSeries = false): Promise<any> {
        // guard against path traversal — resolve inside baseDir only
        const abs = path.resolve(this.baseDir(), relFile);
        if (!abs.startsWith(this.baseDir() + path.sep)) throw new DomainError('invalid archive path');
        let text: string;
        try {
            text = await this.readText(abs);
        } catch (e) {
            const code = (e as NodeJS.ErrnoException).code;
            if (code === 'ENOENT' || code === 'ENOTDIR' || code === 'EISDIR') {
                throw new NotFoundException('archive file not found');
            }
            throw e;
        }
        const data = JSON.parse(text);
        if (includeSeries) return data;
        const { series_tail, ...summary } = data;
        return {
            ...summary,
            series_tail_omitted: series_tail
                ? `${Object.keys(series_tail).length} series (add ?full=1 to see historical bars)`
                : undefined,
        };
    }
}
