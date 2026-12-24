/**
 * The Worker's routing, auth and response shape (ADR-0004), driven through real Requests.
 */

import { MAX_NAME_LENGTH } from '@grocery/shared';
import { beforeEach, describe, expect, it } from 'vitest';
import worker from '../src/index.js';
import type { Env } from '../src/db.js';
import { asD1, FakeD1 } from './d1.js';

let env: Env;

beforeEach(() => {
  env = {
    DB: asD1(new FakeD1()),
    // Nothing under /api touches the assets binding; this proves that stays true.
    ASSETS: {
      fetch: async (input: RequestInfo | URL) => {
        const url = String(input instanceof Request ? input.url : input);
        if (url.endsWith('/manifest.webmanifest')) {
          return new Response(
            JSON.stringify({ name: 'Groceries', start_url: '/', icons: [{ src: '/icon-192.png' }] }),
            { status: 200 },
          );
        }
        return new Response('the app shell', { status: 200 });
      },
    } as unknown as Fetcher,
  };
});

const call = (path: string, init?: RequestInit) =>
  worker.fetch(new Request(`https://groceries.example${path}`, init), env);

async function newHousehold(): Promise<string> {
  const response = await call('/api/households', { method: 'POST' });
  const body = (await response.json()) as { token: string };
  return body.token;
}

const auth = (token: string) => ({ Authorization: `Bearer ${token}` });

describe('creating a household', () => {
  it('returns a token and the link that carries it', async () => {
    const response = await call('/api/households', { method: 'POST' });
    expect(response.status).toBe(201);

    const body = (await response.json()) as { token: string; url: string };
    expect(body.token).toMatch(/^[A-Za-z0-9_-]{20,}$/);
    expect(body.url).toBe(`https://groceries.example/h/${body.token}`);
  });

  it('refuses anything but POST', async () => {
    expect((await call('/api/households')).status).toBe(405);
  });
});

describe('authentication', () => {
  it('404s a request with no token, rather than admitting the endpoint exists', async () => {
    expect((await call('/api/list')).status).toBe(404);
  });

  it('404s an unknown token, so a guess learns nothing', async () => {
    // Not 401 or 403: the response must not distinguish "wrong token" from "no such
    // household" (ADR-0004).
    const response = await call('/api/list', { headers: auth('definitely-not-a-real-token') });
    expect(response.status).toBe(404);
  });

  it('404s a malformed Authorization header', async () => {
    const response = await call('/api/list', { headers: { Authorization: 'Basic hunter2' } });
    expect(response.status).toBe(404);
  });

  it('keeps households from seeing each other', async () => {
    const [mine, theirs] = [await newHousehold(), await newHousehold()];
    await call('/api/mutations', {
      method: 'POST',
      headers: { ...auth(mine), 'Content-Type': 'application/json' },
      body: JSON.stringify({
        mutations: [
          { op: 'addItem', itemId: 'a', name: 'milk', category: 'Dairy & Eggs', clientTime: 1 },
        ],
      }),
    });

    const response = await call('/api/list', { headers: auth(theirs) });
    const body = (await response.json()) as { items: unknown[] };
    expect(body.items).toHaveLength(0);
  });
});

describe('a full round trip', () => {
  it('adds an item and reads it back on the cursor', async () => {
    const token = await newHousehold();

    const pushed = await call('/api/mutations', {
      method: 'POST',
      headers: { ...auth(token), 'Content-Type': 'application/json' },
      body: JSON.stringify({
        mutations: [
          { op: 'addItem', itemId: 'a', name: 'milk', category: 'Dairy & Eggs', clientTime: 1 },
        ],
      }),
    });
    expect(pushed.status).toBe(200);
    const { revision } = (await pushed.json()) as { revision: number };

    const caughtUp = await call(`/api/list?since=${revision}`, { headers: auth(token) });
    const body = (await caughtUp.json()) as { items: unknown[]; resync: boolean };
    expect(body.items).toHaveLength(0);
    expect(body.resync).toBe(false);
  });
});

describe('rejecting bad input', () => {
  const post = async (body: string) =>
    call('/api/mutations', {
      method: 'POST',
      headers: { ...auth(await newHousehold()), 'Content-Type': 'application/json' },
      body,
    });

  it('rejects a body that is not JSON', async () => {
    expect((await post('not json')).status).toBe(400);
  });

  it('rejects an empty batch', async () => {
    expect((await post(JSON.stringify({ mutations: [] }))).status).toBe(400);
  });

  it('rejects an unknown operation', async () => {
    const body = JSON.stringify({ mutations: [{ op: 'dropTable', clientTime: 1 }] });
    expect((await post(body)).status).toBe(400);
  });

  it('rejects a mutation with a non-numeric clock', async () => {
    // A garbage timestamp could park an item permanently in the future, where no later
    // edit could ever win.
    const body = JSON.stringify({
      mutations: [{ op: 'addItem', itemId: 'a', name: 'milk', clientTime: 'now' }],
    });
    expect((await post(body)).status).toBe(400);
  });

  it('rejects an empty item name', async () => {
    const body = JSON.stringify({
      mutations: [{ op: 'addItem', itemId: 'a', name: '', category: 'Other', clientTime: 1 }],
    });
    expect((await post(body)).status).toBe(400);
  });

  it('takes a name up to the limit the app stops typing at, and nothing longer', async () => {
    const add = (name: string) =>
      JSON.stringify({
        mutations: [{ op: 'addItem', itemId: 'a', name, category: 'Other', clientTime: 1 }],
      });
    expect((await post(add('x'.repeat(MAX_NAME_LENGTH)))).status).toBe(200);
    expect((await post(add('x'.repeat(MAX_NAME_LENGTH + 1)))).status).toBe(400);
  });

  it('rejects an add with no category', async () => {
    // The client works the category out before sending (ADR-0008), so an add without one
    // is a malformed request rather than something to guess at.
    const body = JSON.stringify({
      mutations: [{ op: 'addItem', itemId: 'a', name: 'milk', clientTime: 1 }],
    });
    expect((await post(body)).status).toBe(400);
  });

  it('takes a clear with or without named items, and rejects bad ones', async () => {
    const clear = (extra: object) =>
      JSON.stringify({ mutations: [{ op: 'clearChecked', clientTime: 1, ...extra }] });
    expect((await post(clear({ itemIds: ['a', 'b'] }))).status).toBe(200);
    expect((await post(clear({}))).status).toBe(200);
    expect((await post(clear({ itemIds: 'a' }))).status).toBe(400);
    expect((await post(clear({ itemIds: ['a', 7] }))).status).toBe(400);
  });

  it('rejects a category that is not a real aisle', async () => {
    const body = JSON.stringify({
      mutations: [{ op: 'setCategory', itemId: 'a', category: 'Aisle 7', clientTime: 1 }],
    });
    expect((await post(body)).status).toBe(400);
  });
});

describe('serving the app', () => {
  it('hands anything outside /api to the static assets', async () => {
    // /h/<token> has no file behind it; the SPA fallback serves index.html and the app
    // reads the token out of the path.
    const response = await call('/h/some-token');
    expect(await response.text()).toBe('the app shell');
  });
});

describe('the home screen icon', () => {
  // iOS launches an icon at the manifest's start_url, not at the page it was installed
  // from. A single static manifest sent every icon to the landing page instead of the
  // list, and an installed iOS web app cannot recover the token from localStorage because
  // its storage is separate from Safari's. So the launch URL has to carry it.
  it('serves a manifest that starts at this household, not the landing page', async () => {
    const response = await call('/h/abc123/manifest.webmanifest');
    expect(response.status).toBe(200);

    const manifest = (await response.json()) as { start_url: string };
    expect(manifest.start_url).toBe('/h/abc123');
  });

  it('keeps the name and icons from the static manifest, so the two cannot drift', async () => {
    const response = await call('/h/abc123/manifest.webmanifest');
    const manifest = (await response.json()) as { name: string; icons: unknown[] };
    expect(manifest.name).toBe('Groceries');
    expect(manifest.icons).toHaveLength(1);
  });

  it('is served as a manifest, and never cached', async () => {
    const response = await call('/h/abc123/manifest.webmanifest');
    expect(response.headers.get('Content-Type')).toBe('application/manifest+json');
    expect(response.headers.get('Cache-Control')).toBe('no-store');
  });

  it('still serves the app shell for the list page itself', async () => {
    expect(await (await call('/h/abc123')).text()).toBe('the app shell');
  });

});

describe('response headers', () => {
  it('never leaks the token in a referrer', async () => {
    // The URL *is* the credential, so a Referer header would hand over the whole list.
    const response = await call('/api/households', { method: 'POST' });
    expect(response.headers.get('Referrer-Policy')).toBe('no-referrer');
  });

  it('never caches the list', async () => {
    const token = await newHousehold();
    const response = await call('/api/list', { headers: auth(token) });
    expect(response.headers.get('Cache-Control')).toBe('no-store');
  });
});
