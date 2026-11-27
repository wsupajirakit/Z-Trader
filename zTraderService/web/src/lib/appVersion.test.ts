import { describe, expect, it } from 'vitest';
import { isStale, pageBuild, versionLabel } from './appVersion';

function docWith(metas: Record<string, string>): Document {
  const doc = document.implementation.createHTMLDocument('t');
  for (const [name, content] of Object.entries(metas)) {
    const m = doc.createElement('meta');
    m.name = name;
    m.content = content;
    doc.head.append(m);
  }
  return doc;
}

describe('app version', () => {
  it('reads the build the server stamped into the page', () => {
    const b = pageBuild(
      docWith({
        'app-version': '1.1.0',
        'app-commit': '81ca2c9',
        'app-built': '2026-11-27T10:00:00.000Z',
      }),
    );
    expect(b).toEqual({
      version: '1.1.0',
      commit: '81ca2c9',
      built_at: '2026-11-27T10:00:00.000Z',
    });
    expect(versionLabel(b)).toBe('v1.1.0 · 81ca2c9');
  });

  it('a build without a known commit shows the version alone', () => {
    const b = pageBuild(docWith({ 'app-version': '1.1.0', 'app-commit': '' }));
    expect(b?.commit).toBeNull();
    expect(versionLabel(b)).toBe('v1.1.0');
  });

  it('the dev server leaves the placeholders: no build, labelled as such', () => {
    const b = pageBuild(
      docWith({
        'app-version': '__APP_VERSION__',
        'app-commit': '__APP_COMMIT__',
      }),
    );
    expect(b).toBeNull();
    expect(pageBuild(docWith({}))).toBeNull();
    expect(versionLabel(null)).toBe('dev build');
  });

  it('a page is stale only when the server answers with another build', () => {
    const page = { version: '1.1.0', commit: 'aaaaaaa', built_at: null };
    expect(isStale(page, { ...page })).toBe(false);
    expect(isStale(page, { ...page, commit: 'bbbbbbb' })).toBe(true);
    expect(isStale(page, { ...page, version: '1.2.0' })).toBe(true);
    expect(isStale(page, undefined)).toBe(false);
    expect(isStale(null, { ...page })).toBe(false);
  });
});
