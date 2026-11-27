import { execFileSync } from 'child_process';
import { readFileSync, statSync } from 'fs';
import { join } from 'path';

/** which build is running: shown on every dashboard screen and written to the start-up log */
export interface BuildInfo {
    /** package.json version */
    version: string;
    /** short git commit; "-dirty" when the working tree had uncommitted changes; null when unknown */
    commit: string | null;
    /** when the server code was built (ISO, UTC); null when it cannot be read */
    built_at: string | null;
    /** when this process started (ISO, UTC) */
    started_at: string;
    /** one line for people: "v1.1.0 · 81ca2c9" */
    label: string;
}

/** placeholders the dashboard build leaves in index.html; web-app.ts swaps in the values of this build */
export const BUILD_PLACEHOLDERS = {
    version: '__APP_VERSION__',
    commit: '__APP_COMMIT__',
    built: '__APP_BUILT__',
} as const;

const STARTED_AT = new Date().toISOString();
let cached: BuildInfo | null = null;

export function buildInfo(): BuildInfo {
    if (!cached) {
        const version = readVersion();
        const commit = readCommit();
        cached = {
            version,
            commit,
            built_at: readBuiltAt(),
            started_at: STARTED_AT,
            label: `v${version}${commit ? ` · ${commit}` : ''}`,
        };
    }
    return cached;
}

/** index.html with the build placeholders filled in (values are plain version text, escaped anyway) */
export function stampBuild(html: string, info: BuildInfo = buildInfo()): string {
    return html
        .split(BUILD_PLACEHOLDERS.version)
        .join(escapeAttr(info.version))
        .split(BUILD_PLACEHOLDERS.commit)
        .join(escapeAttr(info.commit ?? ''))
        .split(BUILD_PLACEHOLDERS.built)
        .join(escapeAttr(info.built_at ?? ''));
}

function escapeAttr(s: string): string {
    return s.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
}

/** dist/common/build-info.js -> the package root is two levels up; the working directory is the fallback */
function readVersion(): string {
    for (const dir of [join(__dirname, '..', '..'), process.cwd()]) {
        try {
            const v = (JSON.parse(readFileSync(join(dir, 'package.json'), 'utf8')) as { version?: unknown }).version;
            if (typeof v === 'string' && /^[0-9A-Za-z.+-]{1,32}$/.test(v)) return v;
        } catch {
            /* try the next place */
        }
    }
    return 'unknown';
}

/**
 * APP_COMMIT (set by the image build / Coolify) wins. Without it, a run from a git checkout asks git,
 * so a local build is identifiable too. The image has neither git nor .git: that path just returns null.
 */
function readCommit(): string | null {
    const env = process.env.APP_COMMIT?.trim();
    if (env) {
        if (/^[0-9a-f]{7,40}$/i.test(env)) return env.slice(0, 7).toLowerCase();
        return /^[0-9A-Za-z._-]{1,40}$/.test(env) ? env : null;
    }
    const git = (args: string[]) =>
        execFileSync('git', args, {
            cwd: join(__dirname, '..', '..'),
            timeout: 2000,
            encoding: 'utf8',
            stdio: ['ignore', 'pipe', 'ignore'],
        }).trim();
    try {
        const sha = git(['rev-parse', '--short=7', 'HEAD']);
        if (!/^[0-9a-f]{7,40}$/.test(sha)) return null;
        let dirty = false;
        try {
            dirty = git(['status', '--porcelain', '--untracked-files=no', '--', '.']).length > 0;
        } catch {
            /* the commit alone is still worth showing */
        }
        return dirty ? `${sha}-dirty` : sha;
    } catch {
        return null;
    }
}

function readBuiltAt(): string | null {
    try {
        return statSync(join(__dirname, '..', 'main.js')).mtime.toISOString();
    } catch {
        return null;
    }
}
