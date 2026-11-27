import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { after, before, describe, test } from 'node:test';
import { buildInfo, stampBuild } from '../src/config/build.js';
import { startHarness } from './helpers/harness.js';

const pkg = JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8'));

describe('build version', () => {
    let h;
    before(async () => {
        h = await startHarness();
    });
    after(() => h.close());

    test('the page shows the running build without a session (sign-in view and after it share the footer)', async () => {
        for (const url of ['/', '/index.html']) {
            const r = await h.request(url, { headers: { accept: 'text/html' } });
            assert.equal(r.status, 200);
            assert.ok(r.text.includes(`id="appVersion">Z Trader Actor v${pkg.version}`), url);
            assert.ok(!r.text.includes('__APP_BUILD__'), 'placeholder replaced');
            assert.match(String(r.res.headers.get('content-security-policy')), /script-src 'self'/);
        }
    });

    test('the other static files are still served', async () => {
        for (const url of ['/styles.css', '/app.js']) {
            const r = await h.request(url, { headers: { accept: '*/*' } });
            assert.equal(r.status, 200, url);
        }
    });

    test('APP_COMMIT from the image wins and is shortened; anything that is not a plain id is dropped', () => {
        const full = buildInfo({ APP_COMMIT: '0123456789ABCDEF0123456789abcdef01234567' });
        assert.equal(full.commit, '0123456');
        assert.equal(full.label, `v${pkg.version} · 0123456`);
        assert.equal(buildInfo({ APP_COMMIT: '"><script>alert(1)</script>' }).commit, null);
        assert.equal(buildInfo({ APP_COMMIT: 'release-7' }).commit, 'release-7');
    });

    test('the stamped label is escaped', () => {
        assert.equal(
            stampBuild('<i>__APP_BUILD__</i>', { version: 'x', commit: null, label: 'v1 <b>&"' }),
            '<i>v1 &#60;b&#62;&#38;&#34;</i>',
        );
    });
});
