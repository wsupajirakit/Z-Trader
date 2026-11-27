import { afterEach } from 'vitest';

const added: HTMLMetaElement[] = [];

afterEach(() => {
  for (const m of added.splice(0)) m.remove();
});

/** what the server does to index.html: write the build into the page's meta tags (removed after the test) */
export function stampBuild(version = '1.1.0', commit = 'abc1234') {
  for (const [name, content] of [
    ['app-version', version],
    ['app-commit', commit],
    ['app-built', '2026-11-27T10:00:00.000Z'],
  ] as const) {
    const m = document.createElement('meta');
    m.name = name;
    m.content = content;
    document.head.append(m);
    added.push(m);
  }
}
