/**
 * Items handed to us in a link (ADR-0010).
 *
 * The rules that matter: a link never adds a second line for something already waiting
 * on the list, and the panel never claims to know what's on the list before this visit
 * has synced (principle 2).
 */

import { afterEach, describe, expect, it, vi } from 'vitest';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import type { Item } from '@grocery/shared';
import {
  MAX_ITEM_LENGTH,
  MAX_LINK_ITEMS,
  parseAddFragment,
  planAdd,
} from '../src/addFromLink.js';
import { AddFromLink, addOutcome, listCheck, nextOutcome } from '../src/ui/AddFromLink.js';
import { SyncEngine } from '../src/sync/engine.js';
import type { SyncSnapshot } from '../src/sync/index.js';

function item(name: string, checked = false): Item {
  return {
    id: name,
    name,
    nameUpdatedAt: 1,
    checked,
    checkedUpdatedAt: 1,
    category: null,
    categoryUpdatedAt: 1,
    deletedAt: null,
    createdAt: 1,
    revision: 1,
  };
}

function snapshot(over: Partial<SyncSnapshot>): SyncSnapshot {
  return {
    items: [],
    status: 'synced',
    pendingCount: 0,
    lastSyncedAt: null,
    loaded: true,
    ...over,
  };
}

describe('reading the fragment', () => {
  it('reads items in order, with the label', () => {
    expect(parseAddFragment('#add=rolled+oats&add=chia%20seeds&from=Overnight+oats')).toEqual({
      items: ['rolled oats', 'chia seeds'],
      from: 'Overnight oats',
    });
  });

  it('is null for no fragment, another fragment, or only empty items', () => {
    expect(parseAddFragment('')).toBeNull();
    expect(parseAddFragment('#top')).toBeNull();
    expect(parseAddFragment('#add=&add=%20%20')).toBeNull();
  });

  it('keeps names that normalize to nothing apart, unless identical', () => {
    // normalize() strips non-Latin letters, so these all become "".
    expect(parseAddFragment('#add=豆腐&add=茄子&add=豆腐')?.items).toEqual(['豆腐', '茄子']);
  });

  it('drops repeats the way matching sees them', () => {
    expect(parseAddFragment('#add=Milk&add=milk,&add=%20MILK')?.items).toEqual(['Milk']);
  });

  it('cuts a long link down rather than refusing it', () => {
    const many = Array.from({ length: MAX_LINK_ITEMS + 5 }, (_, i) => `add=item${i}`).join('&');
    expect(parseAddFragment(`#${many}`)?.items).toHaveLength(MAX_LINK_ITEMS);
    const long = 'x'.repeat(MAX_ITEM_LENGTH + 50);
    expect(parseAddFragment(`#add=${long}`)?.items[0]).toHaveLength(MAX_ITEM_LENGTH);
  });

  it('never splits an emoji when cutting', () => {
    const name = parseAddFragment(`#add=${encodeURIComponent('🥚'.repeat(MAX_ITEM_LENGTH + 5))}`)!
      .items[0]!;
    expect(Array.from(name)).toHaveLength(MAX_ITEM_LENGTH);
    expect(name).toBe('🥚'.repeat(MAX_ITEM_LENGTH));
  });

  it('keeps & # and + inside a name when the sender used URLSearchParams', () => {
    const p = new URLSearchParams();
    p.append('add', 'salt & pepper #2 + more');
    expect(parseAddFragment(`#${p}`)?.items).toEqual(['salt & pepper #2 + more']);
  });

  it('has no label when from is missing or blank', () => {
    expect(parseAddFragment('#add=eggs')?.from).toBeNull();
    expect(parseAddFragment('#add=eggs&from=%20')?.from).toBeNull();
  });
});

describe('deciding what to add', () => {
  it('skips items already waiting on the list, matched loosely', () => {
    const plan = planAdd(['Whole milk', 'chia seeds'], [item('whole  MILK')]);
    expect(plan).toEqual({ toAdd: ['chia seeds'], alreadyListed: ['Whole milk'] });
  });

  it('does not call a non-Latin item listed because another one is', () => {
    expect(planAdd(['茄子'], [item('豆腐')]).toAdd).toEqual(['茄子']);
    expect(planAdd(['豆腐'], [item('豆腐')]).alreadyListed).toEqual(['豆腐']);
  });

  it('adds an item again when the one on the list is checked off', () => {
    expect(planAdd(['eggs'], [item('eggs', true)]).toAdd).toEqual(['eggs']);
  });
});

describe('whether the list can be trusted', () => {
  it('is checking until this visit has synced', () => {
    expect(listCheck(snapshot({ lastSyncedAt: null, status: 'synced' }))).toBe('checking');
    expect(listCheck(snapshot({ lastSyncedAt: 5 }))).toBe('checked');
  });

  it('says it could not check when offline before any sync', () => {
    expect(listCheck(snapshot({ lastSyncedAt: null, status: 'offline' }))).toBe('unchecked');
  });

  it('offers no Add while offline, even after an earlier sync', () => {
    expect(listCheck(snapshot({ lastSyncedAt: 5, status: 'offline' }))).toBe('unchecked');
  });
});

describe('saying the added items are synced', () => {
  const confirmed = (id: string, rev = 3): Item => ({ ...item(id), id, revision: rev });

  it('waits while offline or while the queue has items', () => {
    expect(addOutcome(snapshot({ status: 'offline' }), ['a'])).toBe('offline');
    expect(addOutcome(snapshot({ pendingCount: 1 }), ['a'])).toBe('sending');
  });

  it('says synced only when the server has confirmed every new id', () => {
    expect(addOutcome(snapshot({ items: [confirmed('a'), confirmed('b')] }), ['a', 'b'])).toBe(
      'synced',
    );
    // A local replay of an unsent add has revision 0.
    expect(addOutcome(snapshot({ items: [confirmed('a', 0)] }), ['a'])).toBe('missing');
  });

  it('is not fooled by an older item with the same name', () => {
    // A recipe re-adds "eggs" when the only "eggs" is checked off. If the new one is
    // rejected, the old one must not count.
    const oldEggs = { ...item('eggs', true), id: 'old', revision: 2 };
    expect(addOutcome(snapshot({ items: [oldEggs] }), ['new'])).toBe('missing');
  });

  it('stays synced once confirmed, even if the other phone deletes the item', () => {
    // Step through the snapshots the panel would see, carrying the outcome forward.
    const seen = [
      snapshot({ pendingCount: 1, items: [confirmed('a', 0)] }),
      snapshot({ items: [confirmed('a')] }),
      snapshot({ items: [] }), // the other phone deleted it
    ];
    let outcome: ReturnType<typeof nextOutcome> | null = null;
    const steps = seen.map((snap) => (outcome = nextOutcome(outcome, snap, ['a'])));
    expect(steps).toEqual(['sending', 'synced', 'synced']);
    // Without carrying it forward, the last step would wrongly say it never arrived.
    expect(nextOutcome(null, seen[2]!, ['a'])).toBe('missing');
  });

  it('never says synced for an empty Add', () => {
    expect(addOutcome(snapshot({}), [])).toBe('missing');
  });
});

describe('a batch the server rejects', () => {
  afterEach(() => vi.unstubAllGlobals());

  function stubBrowser(mutationStatus: number): void {
    const store = new Map<string, string>();
    vi.stubGlobal('localStorage', {
      getItem: (k: string) => store.get(k) ?? null,
      setItem: (k: string, v: string) => void store.set(k, v),
      removeItem: (k: string) => void store.delete(k),
    });
    vi.stubGlobal('navigator', { onLine: true });
    vi.stubGlobal('document', {
      visibilityState: 'hidden',
      addEventListener() {},
      removeEventListener() {},
    });
    vi.stubGlobal('window', { addEventListener() {}, removeEventListener() {} });
    // The other phone's old, checked-off "eggs" is already on the list.
    const oldEggs = { ...item('eggs', true), id: 'old', revision: 2 };
    vi.stubGlobal(
      'fetch',
      vi.fn(async (url: string) =>
        url.startsWith('/api/mutations')
          ? new Response(JSON.stringify({ error: 'bad' }), { status: mutationStatus })
          : new Response(JSON.stringify({ revision: 2, items: [oldEggs], resync: false }), {
              status: 200,
            }),
      ),
    );
  }

  it('is not called synced after a later poll works', async () => {
    // The engine drops a batch the server answers with a 4xx, and the next poll still
    // succeeds with an empty queue -- and finds the old "eggs" by name.
    stubBrowser(400);
    const engine = new SyncEngine('token');
    const id = engine.addItem('eggs')!;
    await vi.waitFor(() => expect(engine.getSnapshot().status).toBe('offline'));
    engine.start(); // a later sync, as the timer or a focus event would run
    await vi.waitFor(() => expect(engine.getSnapshot().status).toBe('synced'));
    engine.stop();
    expect(engine.getSnapshot().pendingCount).toBe(0);
    expect(engine.getSnapshot().items.map((i) => i.name)).toEqual(['eggs']);
    expect(addOutcome(engine.getSnapshot(), [id])).toBe('missing');
  });
});

describe('the panel', () => {
  const request = { items: ['rolled oats', 'chia seeds'], from: 'Overnight oats' };
  const render = (snap: SyncSnapshot) =>
    renderToStaticMarkup(
      createElement(AddFromLink, { request, snapshot: snap, onAdd: () => [], onClose() {} }),
    );

  it('waits, with Add disabled, before the first sync', () => {
    // A cached list from an earlier visit is not enough: it may be stale.
    const html = render(snapshot({ items: [item('rolled oats')], lastSyncedAt: null }));
    expect(html).toContain('Checking your list');
    expect(html).toMatch(/<button[^>]*disabled[^>]*>Add 2</);
    expect(html).not.toContain('already on the list');
  });

  it('marks what is already listed once synced, and offers the rest', () => {
    const html = render(snapshot({ items: [item('rolled oats')], lastSyncedAt: 5 }));
    expect(html).toContain('From: Overnight oats');
    expect(html).toContain('already on the list');
    expect(html).toMatch(/<button[^>]*>Add 1</);
    expect(html).not.toMatch(/<button[^>]*disabled[^>]*>Add 1</);
  });

  it('offers no Add when the first sync failed, and says why', () => {
    // A Safari tab's queue may never be sent, so we don't queue into it (ADR-0010).
    const html = render(snapshot({ status: 'offline', lastSyncedAt: null }));
    expect(html).toContain('Can’t reach the list yet');
    expect(html).not.toContain('Add 2');
  });

  it('has nothing to add when all are already listed', () => {
    const html = render(
      snapshot({ items: [item('rolled oats'), item('chia seeds')], lastSyncedAt: 5 }),
    );
    expect(html).toMatch(/<button[^>]*disabled[^>]*>All on the list</);
  });
});
