/**
 * Cursor behavior around a flush.
 *
 * This exists because of a real bug found by driving two browsers: after sending its
 * offline queue, the client set its cursor to the revision that write created. The
 * revisions in between belonged to the *other* phone -- everything it had done while this
 * one was away -- and the next poll skipped straight past them. The other phone's items
 * never arrived and its deletes never took effect.
 *
 * Only a range fetch may move the cursor.
 */

import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { Item, Mutation } from '@grocery/shared';
import { SyncEngine } from '../src/sync/engine.js';

interface Call {
  url: string;
  body?: unknown;
}

let calls: Call[] = [];

function stubBrowser(): void {
  const store = new Map<string, string>();
  vi.stubGlobal('localStorage', {
    getItem: (k: string) => store.get(k) ?? null,
    setItem: (k: string, v: string) => void store.set(k, v),
    removeItem: (k: string) => void store.delete(k),
  });
  vi.stubGlobal('navigator', { onLine: true });
  vi.stubGlobal('document', { visibilityState: 'hidden', addEventListener() {}, removeEventListener() {} });
  vi.stubGlobal('window', { addEventListener() {}, removeEventListener() {} });
}

/** A server that is already at revision 8 because the other phone has been busy. */
function stubServer(options: { flushRevision: number; listRevision: number; listItems: Item[] }) {
  vi.stubGlobal(
    'fetch',
    vi.fn(async (url: string, init?: RequestInit) => {
      calls.push({ url, body: init?.body ? JSON.parse(String(init.body)) : undefined });
      if (url.startsWith('/api/mutations')) {
        // Echo back what a real server would: the items this batch wrote, stamped with
        // the revision it created.
        const sent = (JSON.parse(String(init?.body)) as { mutations: Mutation[] }).mutations;
        const written = sent
          .filter((m) => m.op === 'addItem')
          .map((m) => ({
            id: m.itemId,
            name: m.name,
            nameUpdatedAt: m.clientTime,
            checked: false,
            checkedUpdatedAt: m.clientTime,
            category: m.category,
            categoryUpdatedAt: m.clientTime,
            deletedAt: null,
            createdAt: m.clientTime,
            revision: options.flushRevision,
          }));
        return new Response(
          JSON.stringify({ revision: options.flushRevision, items: written }),
          { status: 200 },
        );
      }
      // Honor the cursor, like the real endpoint does. This is what makes a cursor that
      // skipped ahead show up as missing items rather than passing silently.
      const since = Number(new URL(url, 'https://x').searchParams.get('since') ?? '0');
      const inRange = options.listItems.filter((item) => item.revision > since);
      return new Response(
        JSON.stringify({ revision: options.listRevision, items: inRange, resync: false }),
        { status: 200 },
      );
    }),
  );
}

const otherPhonesItem: Item = {
  id: 'theirs',
  name: 'coffee',
  nameUpdatedAt: 10,
  checked: false,
  checkedUpdatedAt: 10,
  category: 'Drinks',
  categoryUpdatedAt: 10,
  deletedAt: null,
  createdAt: 10,
  revision: 6,
};

beforeEach(() => {
  calls = [];
  vi.unstubAllGlobals();
  stubBrowser();
});

describe('the cursor after sending queued changes', () => {
  it('polls from the old cursor, not from the revision the flush created', async () => {
    stubServer({ flushRevision: 8, listRevision: 8, listItems: [otherPhonesItem] });

    const engine = new SyncEngine('token');
    engine.addItem('jam');
    await vi.waitFor(() => expect(calls.some((c) => c.url.startsWith('/api/list'))).toBe(true));

    const listCall = calls.find((c) => c.url.startsWith('/api/list'));
    // A fresh client is at 0. If the flush had moved the cursor to 8, this would ask for
    // "since=8" and the other phone's revisions 1-7 would be lost forever.
    expect(listCall?.url).toBe('/api/list?since=0');
  });

  it('picks up the other phone’s items that landed while this one was offline', async () => {
    stubServer({ flushRevision: 8, listRevision: 8, listItems: [otherPhonesItem] });

    const engine = new SyncEngine('token');
    engine.addItem('jam');
    await vi.waitFor(() =>
      expect(engine.getSnapshot().items.map((i) => i.name).sort()).toEqual(['coffee', 'jam']),
    );
  });

  it('applies a delete the other phone made while this one was offline', async () => {
    const theirDelete: Item = { ...otherPhonesItem, id: 'milk', name: 'milk', deletedAt: 999 };
    stubServer({ flushRevision: 8, listRevision: 8, listItems: [theirDelete] });

    const engine = new SyncEngine('token');
    engine.addItem('jam');
    await vi.waitFor(() =>
      expect(engine.getSnapshot().items.map((i) => i.name)).toEqual(['jam']),
    );
  });

  it('clears the queue once the server has taken it', async () => {
    stubServer({ flushRevision: 8, listRevision: 8, listItems: [] });

    const engine = new SyncEngine('token');
    engine.addItem('jam');
    await vi.waitFor(() => expect(engine.getSnapshot().pendingCount).toBe(0));
    expect(engine.getSnapshot().status).toBe('synced');
  });
});

describe('clearing what is checked', () => {
  const queued = () =>
    (JSON.parse(localStorage.getItem('grocery-list:v1')!) as { pending: Mutation[] }).pending;

  it('names the items checked on this screen when it was tapped', () => {
    vi.stubGlobal('fetch', vi.fn(async () => Promise.reject(new TypeError('no signal'))));
    // Real taps never share a millisecond, and a check no newer than its item is ignored.
    let now = 1_000;
    const clock = vi.spyOn(Date, 'now').mockImplementation(() => (now += 1));
    const engine = new SyncEngine('token');
    const milk = engine.addItem('milk')!;
    const bread = engine.addItem('bread')!;
    engine.setChecked(milk, true);
    engine.clearChecked();
    engine.setChecked(bread, true);

    expect(queued().find((m) => m.op === 'clearChecked')).toMatchObject({ itemIds: [milk] });
    expect(engine.getSnapshot().items.map((i) => i.name)).toEqual(['bread']);
    clock.mockRestore();
  });

  it('queues nothing when nothing is checked', () => {
    vi.stubGlobal('fetch', vi.fn(async () => Promise.reject(new TypeError('no signal'))));
    const engine = new SyncEngine('token');
    engine.addItem('milk');
    engine.clearChecked();

    expect(queued().map((m) => m.op)).toEqual(['addItem']);
  });
});

/**
 * The server took the batch but its reply got lost, so the phone sends it again. The second
 * reply lists nothing, because nothing changed the second time.
 */
describe('when changes are sent again after a lost reply', () => {
  const milk: Item = { ...otherPhonesItem, id: 'milk', name: 'milk', checked: true, revision: 5 };

  function stubLostReply(pollItems: Item[]) {
    const server = { sends: 0, pollWorks: false };
    vi.stubGlobal(
      'fetch',
      vi.fn(async (url: string) => {
        if (url.startsWith('/api/mutations')) {
          server.sends += 1;
          if (server.sends === 1) throw new TypeError('Failed to fetch');
          return Response.json({ revision: 7, items: [] });
        }
        if (!server.pollWorks) throw new TypeError('Failed to fetch');
        const since = Number(new URL(url, 'https://x').searchParams.get('since'));
        const items = pollItems.filter((item) => item.revision > since);
        return Response.json({ revision: 7, items, resync: false });
      }),
    );
    return server;
  }

  /** What the screen shows, as "name" or "name (checked)". */
  const shown = (engine: SyncEngine) =>
    engine.getSnapshot().items.map((i) => (i.checked ? `${i.name} (checked)` : i.name));

  function openWithMilk() {
    localStorage.setItem(
      'grocery-list:v1',
      JSON.stringify({ token: 'token', revision: 5, server: { milk }, pending: [], dropped: [] }),
    );
    const handlers = new Map<string, () => void>();
    vi.stubGlobal('window', {
      addEventListener: (type: string, handler: () => void) => void handlers.set(type, handler),
      removeEventListener() {},
    });
    return { engine: new SyncEngine('token'), retry: () => handlers.get('online')?.() };
  }

  it.each<[string, (engine: SyncEngine) => void, string[]]>([
    ['a clear', (engine) => engine.clearChecked(), []],
    ['a delete', (engine) => engine.remove('milk'), []],
    ['an uncheck', (engine) => engine.setChecked('milk', false), ['milk']],
    ['an add', (engine) => engine.addItem('coffee'), ['milk (checked)', 'coffee']],
  ])('never undoes %s on screen while waiting for the next poll', async (_, change, after) => {
    const server = stubLostReply([]);
    const { engine, retry } = openWithMilk();
    change(engine);
    await vi.waitFor(() => expect(engine.getSnapshot().status).toBe('offline'));

    const seen: string[][] = [];
    engine.subscribe(() => seen.push(shown(engine).sort()));
    engine.start();
    retry();
    await vi.waitFor(() => expect(engine.getSnapshot().pendingCount).toBe(0));
    await vi.waitFor(() => expect(engine.getSnapshot().status).toBe('offline'));

    expect(server.sends).toBe(2);
    for (const screen of seen) expect(screen).toEqual([...after].sort());
    // Also after a restart, since the poll that would settle it still hasn't happened.
    expect(shown(new SyncEngine('token')).sort()).toEqual([...after].sort());
  });

  it('drops an add at the next poll if the server never lists it', async () => {
    // Two tabs share the queue. The other one sent this add, jam was then deleted, and our
    // first load skipped the tombstone and moved our cursor past it.
    const jam: Mutation = {
      op: 'addItem', itemId: 'jam', name: 'jam', category: 'Other', clientTime: 10,
    };
    localStorage.setItem(
      'grocery-list:v1',
      JSON.stringify({ token: 'token', revision: 7, server: { milk }, pending: [jam], dropped: [] }),
    );
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => Response.json({ revision: 7, items: [], resync: false })),
    );
    const engine = new SyncEngine('token');
    engine.start();
    await vi.waitFor(() => expect(engine.getSnapshot().status).toBe('synced'));

    expect(engine.getSnapshot().pendingCount).toBe(0);
    expect(shown(engine)).toEqual(['milk (checked)']);
    expect(shown(new SyncEngine('token'))).toEqual(['milk (checked)']);
  });

  it('still lets the other phone win at the next poll', async () => {
    // They unchecked milk before our clear arrived, so the server never cleared it.
    const theirs = { ...milk, checked: false, checkedUpdatedAt: 20, revision: 6 };
    const server = stubLostReply([theirs]);
    const { engine, retry } = openWithMilk();
    engine.clearChecked();
    await vi.waitFor(() => expect(engine.getSnapshot().status).toBe('offline'));

    server.pollWorks = true;
    engine.start();
    retry();
    await vi.waitFor(() => expect(engine.getSnapshot().status).toBe('synced'));
    expect(shown(engine)).toEqual(['milk']);
  });
});

describe('when the network is gone', () => {
  it('keeps the change queued and says so, rather than losing it', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => { throw new TypeError('Failed to fetch'); }));

    const engine = new SyncEngine('token');
    engine.addItem('jam');

    await vi.waitFor(() => expect(engine.getSnapshot().status).toBe('offline'));
    const snapshot = engine.getSnapshot();
    expect(snapshot.pendingCount).toBe(1);
    // The item is on screen immediately regardless -- the network is never on the path
    // between a tap and a pixel.
    expect(snapshot.items.map((i) => i.name)).toEqual(['jam']);
  });

  it('restores the queue from storage after the app is killed and reopened', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => { throw new TypeError('Failed to fetch'); }));

    const first = new SyncEngine('token');
    first.addItem('jam');
    await vi.waitFor(() => expect(first.getSnapshot().pendingCount).toBe(1));

    // iOS freezes and kills backgrounded web apps without warning; a queue that only
    // lived in memory would take the item with it.
    const reopened = new SyncEngine('token');
    expect(reopened.getSnapshot().pendingCount).toBe(1);
    expect(reopened.getSnapshot().items.map((i) => i.name)).toEqual(['jam']);
  });

  it('starts clean for a different household on the same browser', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => { throw new TypeError('Failed to fetch'); }));

    const mine = new SyncEngine('token');
    mine.addItem('jam');
    await vi.waitFor(() => expect(mine.getSnapshot().pendingCount).toBe(1));

    expect(new SyncEngine('a-different-token').getSnapshot().items).toEqual([]);
  });
});

/**
 * Nothing leaves the queue unless the server took it or can never take it.
 *
 * Any 4xx except 404 used to empty the whole queue, even one that came from Cloudflare
 * rather than our API, and even one that answered a fetch. The next good sync then said
 * "Synced", so the loss was invisible.
 */
describe('when a request is refused', () => {
  type Respond = (url: string, sent: Mutation[]) => Response | undefined;

  /**
   * A server that refuses the names the real one does and remembers what it took.
   * `respond` can answer first, standing in for whatever sits in front of our API.
   */
  function stubApi(initial: Respond) {
    const taken: Item[] = [];
    const api = {
      respond: initial,
      requests: 0,
      names: () => taken.map((item) => item.name),
    };
    vi.stubGlobal(
      'fetch',
      vi.fn(async (url: string, init?: RequestInit) => {
        api.requests += 1;
        const sent = init?.body
          ? (JSON.parse(String(init.body)) as { mutations: Mutation[] }).mutations
          : [];
        const early = api.respond(url, sent);
        if (early) return early;
        if (url.startsWith('/api/mutations')) {
          // All or nothing, like the real endpoint: one bad change refuses the batch.
          if (sent.some((m) => 'name' in m && m.name.length > 200)) return malformed();
          for (const m of sent) {
            if (m.op !== 'addItem' || taken.some((item) => item.id === m.itemId)) continue;
            taken.push({
              ...otherPhonesItem,
              id: m.itemId,
              name: m.name,
              category: m.category,
              createdAt: m.clientTime,
              revision: taken.length + 1,
            });
          }
        }
        return Response.json({ revision: taken.length, items: taken, resync: false });
      }),
    );
    return api;
  }

  const malformed = () => Response.json({ error: 'malformed mutation' }, { status: 400 });
  const noSignal: Respond = () => {
    throw new TypeError('Failed to fetch');
  };
  const working: Respond = () => undefined;

  /** A started engine, plus a way to make it try again without waiting for the timer. */
  function startEngine() {
    const handlers = new Map<string, () => void>();
    vi.stubGlobal('window', {
      addEventListener: (type: string, handler: () => void) => void handlers.set(type, handler),
      removeEventListener() {},
    });
    const engine = new SyncEngine('token');
    engine.start();
    return { engine, retry: () => handlers.get('online')?.() };
  }

  it.each([403, 405, 408, 429])('keeps the queue through a %i and sends it later', async (status) => {
    const api = stubApi((url) =>
      url.startsWith('/api/mutations') ? new Response('no', { status }) : undefined,
    );
    const { engine, retry } = startEngine();
    engine.addItem('jam');
    engine.addItem('bread');

    await vi.waitFor(() => expect(engine.getSnapshot().status).toBe('offline'));
    expect(engine.getSnapshot().pendingCount).toBe(2);
    expect(new SyncEngine('token').getSnapshot().pendingCount).toBe(2);

    api.respond = working;
    retry();
    await vi.waitFor(() => expect(engine.getSnapshot().pendingCount).toBe(0));
    expect(api.names()).toEqual(['jam', 'bread']);
  });

  it('keeps the queue through a 400 that did not come from our API', async () => {
    stubApi((url) =>
      url.startsWith('/api/mutations')
        ? new Response('<h1>400 Bad Request</h1>', { status: 400 })
        : undefined,
    );
    const { engine } = startEngine();
    engine.addItem('jam');

    await vi.waitFor(() => expect(engine.getSnapshot().status).toBe('offline'));
    expect(engine.getSnapshot().pendingCount).toBe(1);
  });

  it.each([{}, null, { items: {} }, { ok: true }])(
    'keeps the queue through a 200 that did not come from our API: %j',
    async (reply) => {
      const api = stubApi((url) =>
        url.startsWith('/api/mutations') ? Response.json(reply) : undefined,
      );
      const { engine, retry } = startEngine();
      engine.addItem('jam');

      await vi.waitFor(() => expect(engine.getSnapshot().status).toBe('offline'));
      expect(engine.getSnapshot().pendingCount).toBe(1);
      expect(new SyncEngine('token').getSnapshot().pendingCount).toBe(1);

      api.respond = working;
      retry();
      await vi.waitFor(() => expect(api.names()).toEqual(['jam']));
    },
  );

  it.each([{ items: [] }, { revision: 3 }, { revision: '3', items: [] }, {}, null])(
    'keeps later changes when a poll gets a 200 that did not come from our API: %j',
    async (reply) => {
      const api = stubApi((url) => (url.startsWith('/api/list') ? Response.json(reply) : undefined));
      const { engine, retry } = startEngine();
      await vi.waitFor(() => expect(engine.getSnapshot().status).toBe('offline'));

      // Saving that reply is what would lose a change queued after it, at the next open.
      api.respond = (url) =>
        url.startsWith('/api/mutations') ? new Response('', { status: 503 }) : Response.json(reply);
      engine.addItem('jam');
      expect(new SyncEngine('token').getSnapshot().pendingCount).toBe(1);

      api.respond = working;
      retry();
      await vi.waitFor(() => expect(api.names()).toEqual(['jam']));
    },
  );

  it('drops only the change that can never succeed, and sends the rest', async () => {
    const api = stubApi(noSignal);
    const { engine, retry } = startEngine();
    engine.addItem('jam');
    engine.addItem('x'.repeat(201));
    engine.addItem('bread');
    await vi.waitFor(() => expect(engine.getSnapshot().status).toBe('offline'));
    expect(engine.getSnapshot().pendingCount).toBe(3);

    api.respond = working;
    retry();
    await vi.waitFor(() => expect(engine.getSnapshot().pendingCount).toBe(0));
    expect(api.names()).toEqual(['jam', 'bread']);
    await vi.waitFor(() => expect(engine.getSnapshot().status).toBe('synced'));
    expect(engine.getSnapshot().items.map((item) => item.name).sort()).toEqual(['bread', 'jam']);
  });

  it('says what it dropped until that is dismissed, even across a restart', async () => {
    stubApi(working);
    const { engine } = startEngine();
    const milk = engine.addItem('oat milk')!;
    engine.addItem('x'.repeat(201));
    engine.rename(milk, 'y'.repeat(201));
    engine.rename(milk, 'z'.repeat(201)); // the same loss again, said once

    const expected = [
      { kind: 'item', name: 'x'.repeat(201) },
      { kind: 'change', name: 'oat milk' },
    ];
    await vi.waitFor(() => expect(engine.getSnapshot().status).toBe('synced'));
    expect(engine.getSnapshot().dropped).toEqual(expected);
    expect(new SyncEngine('token').getSnapshot().dropped).toEqual(expected);

    engine.dismissDropped();
    expect(engine.getSnapshot().dropped).toEqual([]);
    expect(new SyncEngine('token').getSnapshot().dropped).toEqual([]);
  });

  it('still loads a queue saved before dropped changes were recorded', () => {
    const pending: Mutation[] = [
      { op: 'addItem', itemId: 'a', name: 'jam', category: 'Other', clientTime: 1 },
    ];
    localStorage.setItem(
      'grocery-list:v1',
      JSON.stringify({ token: 'token', revision: 0, server: {}, pending }),
    );
    const snapshot = new SyncEngine('token').getSnapshot();
    expect(snapshot.pendingCount).toBe(1);
    expect(snapshot.dropped).toEqual([]);
  });

  it('never says "Synced" while refused changes are still being worked through', async () => {
    const api = stubApi(noSignal);
    const { engine, retry } = startEngine();
    // Enough bad changes that finding them all takes more requests than one tick allows.
    for (let i = 0; i < 12; i += 1) engine.addItem('x'.repeat(201));
    engine.addItem('jam');
    await vi.waitFor(() => expect(engine.getSnapshot().status).toBe('offline'));

    const claims: number[] = [];
    engine.subscribe(() => {
      const { status, pendingCount } = engine.getSnapshot();
      if (status === 'synced') claims.push(pendingCount);
    });
    api.respond = working;
    await vi.waitFor(() => {
      retry();
      expect(api.names()).toEqual(['jam']);
    });
    await vi.waitFor(() => expect(engine.getSnapshot().status).toBe('synced'));
    expect(claims.every((pending) => pending === 0)).toBe(true);
  });

  it('gets a full batch past one bad change, wherever it sits', async () => {
    for (const position of [0, 250, 499]) {
      localStorage.removeItem('grocery-list:v1');
      const api = stubApi(noSignal);
      const names = Array.from({ length: 500 }, (_, i) =>
        i === position ? 'x'.repeat(201) : `item ${i}`,
      );
      const pending: Mutation[] = names.map((name, i) => ({
        op: 'addItem', itemId: `id-${i}`, name, category: 'Other', clientTime: i + 1,
      }));
      localStorage.setItem(
        'grocery-list:v1',
        JSON.stringify({ token: 'token', revision: 0, server: {}, pending }),
      );
      api.respond = working;
      const { engine, retry } = startEngine();
      await vi.waitFor(() => {
        retry();
        expect(engine.getSnapshot().pendingCount).toBe(0);
      });
      expect(api.names()).toEqual(names.filter((_, i) => i !== position));
    }
  });

  it.each([400, 403])('never drops a queued change because a fetch got a %i', async (status) => {
    let addedDuringFetch = false;
    const api = stubApi((url) => {
      if (!url.startsWith('/api/list')) return undefined;
      // The change lands while the fetch is in the air, so it is still queued when the
      // fetch is refused. Our own 400 body, to show that even that is not a verdict here.
      if (!addedDuringFetch) {
        addedDuringFetch = true;
        engine.addItem('bread');
      }
      return status === 400 ? malformed() : new Response('no', { status });
    });
    const { engine } = startEngine();

    await vi.waitFor(() => expect(api.names()).toEqual(['bread']));
  });
});
