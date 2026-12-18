/**
 * A data key behind a proxy (TRUST_PROXY=1): the app can tell whether the client spoke HTTPS, and a
 * key sent in the clear is refused. Its own file because TRUST_PROXY is read once per process.
 */
import { after, before, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import request from 'supertest';
import { ADMIN, startApp, type TestApp } from './helpers/app.mts';

let t: TestApp;
before(async () => {
    t = await startApp({ TRUST_PROXY: '1' });
});
after(async () => {
    await t.close();
});

describe('a data key behind an HTTPS proxy', () => {
    it('is accepted when the proxy says the client used HTTPS, and refused over plain HTTP', async () => {
        const agent = request.agent(t.server);
        // behind the proxy the session cookie is Secure: the agent has to look like an HTTPS client too
        const login = await agent.post('/api/auth/login').set('X-Forwarded-Proto', 'https').send(ADMIN).expect(200);
        const cookie = (login.headers['set-cookie'] as unknown as string[])[0].split(';')[0];
        const made = await request(t.server)
            .post('/api/data-keys')
            .set('X-Forwarded-Proto', 'https')
            .set('Cookie', cookie)
            .set('x-csrf-token', login.body.csrfToken as string)
            .send({ label: 'Laptop' })
            .expect(201);
        const bearer = { Authorization: `Bearer ${made.body.key as string}` };

        await request(t.server)
            .get('/api/research/why-no-trade')
            .set(bearer)
            .set('X-Forwarded-Proto', 'https')
            .expect(200);
        const plain = await request(t.server).get('/api/research/why-no-trade').set(bearer).expect(403);
        assert.equal(plain.body.message, 'A data key is accepted over HTTPS only');
        const http = await request(t.server)
            .get('/api/research/why-no-trade')
            .set(bearer)
            .set('X-Forwarded-Proto', 'http')
            .expect(403);
        assert.equal(http.body.message, 'A data key is accepted over HTTPS only');
    });
});
