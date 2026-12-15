import type { GoldMode } from '../api/types';
import { validateArchiveSearch } from '../features/archive/archiveSearch';
import { NAV } from './navConfig';

/**
 * One step of the breadcrumb. `to` = where a click on it leads; the last step is the page being
 * shown and has none. `mode` goes with `to` = the archive: the list narrowed to that mode.
 */
export interface Crumb {
  label: string;
  to?: string;
  mode?: GoldMode;
}

function decoded(part: string): string {
  try {
    return decodeURIComponent(part);
  } catch {
    return part;
  }
}

/**
 * The way from Home to the page at `pathname`: every step before the last leads back to its page.
 * An archive round sits under its mode, which leads to the list of that mode's rounds; the list
 * itself shows the mode it is narrowed to as a step, so "Archive" leads back to every round.
 */
export function breadcrumb(
  pathname: string,
  search: Record<string, unknown> = {},
): Crumb[] {
  const crumbs: Crumb[] = [{ label: 'Home', to: '/' }];
  if (pathname === '/') {
    crumbs.push({ label: 'Terminal' });
    return crumbs;
  }
  const hit = [...NAV]
    .sort((a, b) => b.to.length - a.to.length)
    .find(
      (n) =>
        n.to !== '/' && (pathname === n.to || pathname.startsWith(`${n.to}/`)),
    );
  const rest = (hit ? pathname.slice(hit.to.length) : pathname)
    .split('/')
    .filter(Boolean)
    .map(decoded);
  if (hit) crumbs.push({ label: hit.label, to: hit.to });
  if (hit?.id === 'archive') {
    const [mode, ...deeper] = rest;
    const listMode = validateArchiveSearch(mode ? { mode } : search).mode;
    if (mode) {
      // a mode the list cannot be narrowed to leads nowhere
      crumbs.push(
        listMode
          ? { label: mode, to: hit.to, mode: listMode }
          : { label: mode },
      );
    } else if (listMode) {
      crumbs.push({ label: listMode });
    }
    crumbs.push(...deeper.map((label) => ({ label })));
  } else {
    crumbs.push(...rest.map((label) => ({ label })));
  }
  // the last step is where the reader is
  const last = crumbs[crumbs.length - 1];
  if (last) {
    delete last.to;
    delete last.mode;
  }
  return crumbs;
}
