import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const ROOT = fileURLToPath(new URL('../../', import.meta.url));

/** placeholder in public/index.html, replaced by the label of the running build */
export const BUILD_PLACEHOLDER = '__APP_BUILD__';

function readVersion() {
    try {
        const v = JSON.parse(readFileSync(new URL('../../package.json', import.meta.url), 'utf8')).version;
        return typeof v === 'string' && /^[0-9A-Za-z.+-]{1,32}$/.test(v) ? v : 'unknown';
    } catch {
        return 'unknown';
    }
}

/** APP_COMMIT (set by the image build) wins; a run from a git checkout asks git; otherwise unknown */
function readCommit(env) {
    const fromEnv = env.APP_COMMIT?.trim();
    if (fromEnv) {
        if (/^[0-9a-f]{7,40}$/i.test(fromEnv)) return fromEnv.slice(0, 7).toLowerCase();
        return /^[0-9A-Za-z._-]{1,40}$/.test(fromEnv) ? fromEnv : null;
    }
    const git = (args) =>
        execFileSync('git', args, {
            cwd: ROOT,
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

/**
 * Which build is running: shown on the sign-in view and the signed-in view, and in the start-up log.
 * @param {NodeJS.ProcessEnv} [env]
 * @returns {{ version: string, commit: string | null, label: string }}
 */
export function buildInfo(env = process.env) {
    const version = readVersion();
    const commit = readCommit(env);
    return { version, commit, label: `v${version}${commit ? ` · ${commit}` : ''}` };
}

/** index.html with the build label written in (escaped: it lands in HTML text) */
export function stampBuild(html, info) {
    const safe = info.label.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
    return html.split(BUILD_PLACEHOLDER).join(safe);
}
