/**
 * The app shell must never be served as a redirect.
 *
 * The service worker answers every `/h/<token>` navigation with `/index.html`. When iOS has
 * thrown away the cached copy, it fetches that path from the network instead. Cloudflare's
 * default `html_handling` answers `/index.html` with a 307 to `/`, and browsers refuse a
 * redirected response from a service worker, so the list would not open at all: Safari said
 * "Response served by service worker has redirections".
 *
 * This runs the real wrangler.toml against the real build, because the redirect comes from
 * Cloudflare's asset server and not from any code of ours.
 */

import { request } from 'node:http';
import type { IncomingHttpHeaders } from 'node:http';
import { fileURLToPath } from 'node:url';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { unstable_startWorker } from 'wrangler';
import { SECURITY_HEADERS } from '../../api/src/http.js';

const config = fileURLToPath(new URL('../../api/wrangler.toml', import.meta.url));

let worker: Awaited<ReturnType<typeof unstable_startWorker>>;

beforeAll(async () => {
  worker = await unstable_startWorker({
    config,
    dev: { server: { port: 0 }, inspector: false, watch: false, persist: false, logLevel: 'error' },
  });
  await worker.ready;
}, 60_000);

afterAll(async () => {
  await worker?.dispose();
});

const get = async (path: string) => {
  const response = await worker.fetch(new URL(path, 'http://localhost').href, {
    redirect: 'manual',
  });
  return { status: response.status, body: await response.text() };
};

/**
 * Opens a path the way a browser does. `Sec-Fetch-Mode: navigate` is what makes Cloudflare
 * skip the Worker, and fetch() won't let us set it.
 */
const open = async (path: string) => {
  const url = new URL(path, await worker.url);
  return new Promise<IncomingHttpHeaders>((resolve, reject) => {
    request(url, { headers: { 'Sec-Fetch-Mode': 'navigate' } }, (response) => {
      response.resume();
      resolve(response.headers);
    })
      .on('error', reject)
      .end();
  });
};

describe('the app shell, as the Worker really serves it', () => {
  it.each(['/index.html', '/', '/h/some-token'])('serves %s directly, not as a redirect', async (path) => {
    const { status, body } = await get(path);
    expect(status).toBe(200);
    expect(body).toContain('<div id="root">');
  });

  it('still serves real files as themselves', async () => {
    const { status, body } = await get('/manifest.webmanifest');
    expect(status).toBe(200);
    expect(JSON.parse(body)).toHaveProperty('name', 'Groceries');
  });

  it.each(['/', '/h/some-token', '/index.html', '/sw.js', '/api/list'])(
    'sends the security headers when a browser opens %s',
    async (path) => {
      const headers = await open(path);
      for (const [name, value] of Object.entries(SECURITY_HEADERS)) {
        expect(headers[name.toLowerCase()], name).toBe(value);
      }
    },
  );

  it('still sends /api to the Worker', async () => {
    expect((await get('/api/list')).status).toBe(404);
  });
});
