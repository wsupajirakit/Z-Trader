import { dateTime } from './format';

/** which build is running (server: src/common/build-info.ts) */
export interface AppBuild {
  /** package version, e.g. "1.1.0" */
  version: string;
  /** short git commit, "-dirty" when built from uncommitted changes; null when unknown */
  commit: string | null;
  /** ISO time the server code was built; null when unknown */
  built_at: string | null;
  /** ISO time the server process started (only the live server answer has it) */
  started_at?: string;
}

function meta(name: string, doc: Document): string | null {
  const v = doc
    .querySelector<HTMLMetaElement>(`meta[name="${name}"]`)
    ?.content.trim();
  // the Vite dev server serves index.html untouched, placeholders included
  return v && !v.startsWith('__') ? v : null;
}

/**
 * The build this page was loaded from. The server stamps it into index.html, so it is known on every
 * screen, signed in or not, without a request. Null on the Vite dev server.
 */
export function pageBuild(doc: Document = document): AppBuild | null {
  const version = meta('app-version', doc);
  if (!version) return null;
  return {
    version,
    commit: meta('app-commit', doc),
    built_at: meta('app-built', doc),
  };
}

/** "v1.1.0 · 81ca2c9" — the one line shown everywhere */
export function versionLabel(b: AppBuild | null | undefined): string {
  if (!b) return 'dev build';
  return `v${b.version}${b.commit ? ` · ${b.commit}` : ''}`;
}

/** true when the server answering now is a different build from the one this page was loaded from */
export function isStale(page: AppBuild | null, server: AppBuild | undefined) {
  if (!page || !server) return false;
  return page.version !== server.version || page.commit !== server.commit;
}

/** the details behind the one-line label (tooltip) */
export function buildDetails(b: AppBuild | null): string {
  if (!b)
    return 'Development server: the page is not served by a built release';
  const parts = [`Version ${b.version}`];
  if (b.commit) parts.push(`commit ${b.commit}`);
  if (b.built_at) parts.push(`built ${dateTime(b.built_at)}`);
  return parts.join(' · ');
}
