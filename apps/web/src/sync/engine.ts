/**
 * The sync loop (ADR-0005).
 *
 * Two rules shape all of this. Nothing waits on the network -- every action applies
 * locally first and is queued durably. And we *pull* on a cursor rather than listening
 * for pushes, so there is no message that can go missing: if this phone is behind, the
 * next poll returns the gap, whether that gap is one item or a hundred. Recovery is the
 * same code path as the ordinary case, which means it runs every few seconds instead of
 * once a year.
 */

import {
  categorize,
  rememberedCategories,
  type Category,
  type Item,
  type Mutation,
  type MutationsResponse,
} from '@grocery/shared';
import { fetchChanges, pushMutations, RefusedError } from './client.js';
import { highestRevision, mergeChanges, replay, visibleItems, type ItemMap } from './merge.js';
import { load, save, type DroppedChange } from './storage.js';

export type SyncStatus = 'synced' | 'syncing' | 'offline';

export interface SyncSnapshot {
  items: Item[];
  status: SyncStatus;
  pendingCount: number;
  /** Changes the server refused for good, until the user dismisses them. */
  dropped: DroppedChange[];
  lastSyncedAt: number | null;
  /** False until we have either restored a cached list or heard from the server. */
  loaded: boolean;
}

/** Poll cadence while the app is open and being used. */
const ACTIVE_INTERVAL_MS = 3_000;
/** Poll cadence while the app is open but untouched. */
const IDLE_INTERVAL_MS = 10_000;
/** How long after a tap we keep treating the session as active. */
const ACTIVE_WINDOW_MS = 2 * 60 * 1000;
/** Matches the server's per-request cap. */
const MAX_BATCH = 500;
/**
 * Stops a pathological backlog from monopolizing one tick.
 *
 * Not below 10: that is what halving a full batch down to one change takes, and a tick
 * that stopped short would start over from the full batch every time.
 */
const MAX_BATCHES_PER_TICK = 10;

export class SyncEngine {
  private server: ItemMap = {};
  private pending: Mutation[] = [];
  private dropped: DroppedChange[] = [];
  private revision = 0;
  private online = true;
  private inFlight = false;
  private syncAgain = false;
  private loaded = false;
  private lastSyncedAt: number | null = null;
  private lastInteraction = Date.now();
  private timer: ReturnType<typeof setTimeout> | null = null;
  private listeners = new Set<() => void>();
  private snapshot: SyncSnapshot;

  constructor(private readonly token: string) {
    const restored = load(token);
    if (restored) {
      this.server = restored.server;
      this.pending = restored.pending;
      this.dropped = restored.dropped;
      this.revision = restored.revision;
      // A cached list renders instantly on a cold open with no signal, which is most of
      // the point of installing this to the home screen at all.
      this.loaded = true;
    }
    this.online = typeof navigator === 'undefined' || navigator.onLine !== false;
    this.snapshot = this.buildSnapshot();
  }

  start(): void {
    window.addEventListener('online', this.handleOnline);
    window.addEventListener('offline', this.handleOffline);
    window.addEventListener('focus', this.handleWake);
    document.addEventListener('visibilitychange', this.handleVisibility);
    void this.syncNow();
    this.schedule();
  }

  stop(): void {
    window.removeEventListener('online', this.handleOnline);
    window.removeEventListener('offline', this.handleOffline);
    window.removeEventListener('focus', this.handleWake);
    document.removeEventListener('visibilitychange', this.handleVisibility);
    if (this.timer) clearTimeout(this.timer);
    this.timer = null;
  }

  subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  };

  getSnapshot = (): SyncSnapshot => this.snapshot;

  // --- user actions -------------------------------------------------------------------

  /** Returns the new item's id, so a caller can tell when the server has it (ADR-0010). */
  addItem(name: string): string | null {
    const trimmed = name.trim();
    if (!trimmed) return null;
    const itemId = crypto.randomUUID();
    // The id and the category are both decided here, before the network is involved. The
    // id is what makes a retried request impossible to turn into a duplicate line; the
    // category is what makes an offline add land in the right aisle immediately
    // (ADR-0008).
    this.enqueue({
      op: 'addItem',
      itemId,
      name: trimmed,
      category: categorize(trimmed, this.remembered()),
      clientTime: Date.now(),
    });
    return itemId;
  }

  setCategory(itemId: string, category: Category): void {
    this.enqueue({ op: 'setCategory', itemId, category, clientTime: Date.now() });
  }

  rename(itemId: string, name: string): void {
    const trimmed = name.trim();
    if (!trimmed) return;
    this.enqueue({ op: 'renameItem', itemId, name: trimmed, clientTime: Date.now() });
  }

  setChecked(itemId: string, checked: boolean): void {
    this.enqueue({ op: 'setChecked', itemId, checked, clientTime: Date.now() });
  }

  remove(itemId: string): void {
    this.enqueue({ op: 'deleteItem', itemId, clientTime: Date.now() });
  }

  /** Names what is checked on this screen now, so a resend can't clear anything else. */
  clearChecked(): void {
    const itemIds = this.snapshot.items.filter((item) => item.checked).map((item) => item.id);
    if (itemIds.length === 0) return;
    this.enqueue({ op: 'clearChecked', itemIds, clientTime: Date.now() });
  }

  /** The user has read what couldn't be saved. */
  dismissDropped(): void {
    this.dropped = [];
    this.persist();
    this.emit();
  }

  // --- internals ----------------------------------------------------------------------

  /**
   * What this household has already decided about item names, tombstones included.
   *
   * Correcting "oat milk" to Dairy & Eggs once should make next week's "oat milk" land
   * there too. Best-effort by design: a replica rebuilt by a full resync has forgotten,
   * and falls back to the dictionary (ADR-0008).
   */
  private remembered(): ReadonlyMap<string, Category> {
    return rememberedCategories(Object.values(replay(this.server, this.pending)));
  }

  private enqueue(mutation: Mutation): void {
    this.pending = [...this.pending, mutation];
    this.lastInteraction = Date.now();
    this.persist();
    this.emit();
    void this.syncNow();
    this.schedule();
  }

  private handleOnline = (): void => {
    this.online = true;
    void this.syncNow();
  };

  private handleOffline = (): void => {
    this.online = false;
    this.emit();
  };

  private handleWake = (): void => {
    this.lastInteraction = Date.now();
    void this.syncNow();
    this.schedule();
  };

  private handleVisibility = (): void => {
    if (document.visibilityState === 'visible') this.handleWake();
    else this.schedule();
  };

  private schedule(): void {
    if (this.timer) clearTimeout(this.timer);
    this.timer = null;
    // Nothing to show while backgrounded, so nothing worth spending battery on.
    if (typeof document !== 'undefined' && document.visibilityState === 'hidden') return;

    const active = Date.now() - this.lastInteraction < ACTIVE_WINDOW_MS;
    this.timer = setTimeout(() => {
      void this.syncNow().then(() => this.schedule());
    }, active ? ACTIVE_INTERVAL_MS : IDLE_INTERVAL_MS);
  }

  private async syncNow(): Promise<void> {
    if (this.inFlight) {
      // Coalesce: whatever prompted this will be covered by the run already going.
      this.syncAgain = true;
      return;
    }
    this.inFlight = true;
    this.emit();

    try {
      await this.flush();
      await this.poll();
      this.online = true;
      this.lastSyncedAt = Date.now();
      this.loaded = true;
    } catch {
      // Whatever went wrong -- no signal, a 5xx, a 403 or 429 from something in front of
      // our API -- can pass, so the queue stays and the next tick tries again. The one
      // answer that can't pass never gets here: flush() deals with it.
      this.online = false;
    } finally {
      this.inFlight = false;
      this.emit();
    }

    if (this.syncAgain) {
      this.syncAgain = false;
      await this.syncNow();
    }
  }

  /**
   * Send the queue, oldest first.
   *
   * The server takes a batch whole or not at all, so one change it can never accept
   * refuses all of them. Halving until that change is alone lets it be dropped by itself
   * instead of blocking the others or taking them with it. Resending the halves is safe
   * because a refused batch wrote nothing.
   */
  private async flush(): Promise<void> {
    let size = MAX_BATCH;
    for (let i = 0; i < MAX_BATCHES_PER_TICK && this.pending.length > 0; i += 1) {
      const batch = this.pending.slice(0, size);
      let result: MutationsResponse;
      try {
        result = await pushMutations(this.token, batch);
      } catch (error) {
        if (!(error instanceof RefusedError)) throw error;
        if (batch.length > 1) {
          size = Math.ceil(batch.length / 2);
        } else {
          this.noteDropped(batch[0]!);
          this.pending = this.pending.slice(1);
          size = MAX_BATCH;
          this.persist();
          this.emit();
        }
        continue;
      }
      // Only the mutations we actually sent leave the queue; anything queued while the
      // request was in flight stays for the next pass.
      this.pending = this.pending.slice(batch.length);
      // Keep showing what the batch did, not just what the reply lists. A batch sent again
      // after a lost reply changes nothing the second time, so its reply is empty, and a
      // cleared item would come back until the next poll. The poll settles anything the
      // server decided differently.
      this.server = mergeChanges(replay(this.server, batch), result.items);
      // Deliberately NOT advancing the cursor to result.revision. Our write lands at the
      // newest revision, but the revisions between our old cursor and that one belong to
      // the other phone -- everything it did while we were offline. Jumping the cursor
      // forward here would skip them permanently. Only poll(), which fetches a whole
      // range, is allowed to move the cursor.
      this.persist();
      this.emit();
    }
  }

  /** Remember a refused change, so the phone can say so instead of losing it silently. */
  private noteDropped(mutation: Mutation): void {
    // Everything queued earlier has already been sent, so the server copy has the name
    // the user sees -- for a refused rename, the one the item still has.
    const change: DroppedChange =
      mutation.op === 'addItem'
        ? { kind: 'item', name: mutation.name }
        : {
            kind: 'change',
            name: 'itemId' in mutation ? (this.server[mutation.itemId]?.name ?? null) : null,
          };
    // Trying the same thing again shouldn't stack up the same sentence.
    if (this.dropped.some((d) => d.kind === change.kind && d.name === change.name)) return;
    this.dropped = [...this.dropped, change];
  }

  private async poll(): Promise<void> {
    const response = await fetchChanges(this.token, this.revision);
    this.server = response.resync
      ? Object.fromEntries(response.items.map((item) => [item.id, item]))
      : mergeChanges(this.server, response.items);
    // Revision 0 means flush() added the item but no reply has listed it. If the server
    // still had it, this poll would have. It was deleted before our cursor (by another tab
    // of this browser, say), so no later poll would ever take it off the screen.
    this.server = Object.fromEntries(
      Object.entries(this.server).filter(([, item]) => item.revision > 0),
    );
    this.revision = Math.max(response.revision, highestRevision(response.items, this.revision));
    this.persist();
  }

  private persist(): void {
    save({
      token: this.token,
      revision: this.revision,
      server: this.server,
      pending: this.pending,
      dropped: this.dropped,
    });
  }

  private buildSnapshot(): SyncSnapshot {
    return {
      items: visibleItems(replay(this.server, this.pending)),
      status: this.status(),
      pendingCount: this.pending.length,
      dropped: this.dropped,
      lastSyncedAt: this.lastSyncedAt,
      loaded: this.loaded,
    };
  }

  private status(): SyncStatus {
    if (!this.online) return 'offline';
    // Only call it "syncing" when there is unsent work. A routine poll flickering the
    // status every three seconds would train people to ignore the one line on screen
    // that has to be believed (principle 2).
    // Unsent work counts even between requests: a tick can end with some still queued.
    if (this.pending.length > 0) return 'syncing';
    return 'synced';
  }

  private emit(): void {
    this.snapshot = this.buildSnapshot();
    for (const listener of this.listeners) listener();
  }
}
