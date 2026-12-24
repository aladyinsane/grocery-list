/**
 * "Add these to the list?" -- items handed to us in a link (ADR-0010).
 *
 * Confirm first: a link can be opened by accident or by a restored tab, and an unasked
 * batch of items is a list that's quietly wrong. And only say "already on the list"
 * after this visit has synced: on a fresh Safari tab there is nothing cached, and
 * guessing would break principle 2.
 */

import { useRef, useState } from 'react';
import { allConfirmed, planAdd, type AddRequest } from '../addFromLink.js';
import type { SyncSnapshot } from '../sync/index.js';

export type ListCheck = 'checking' | 'checked' | 'unchecked';

/**
 * Whether we can trust the list enough to skip items already on it.
 *
 * `lastSyncedAt` is set only by a successful sync and never restored from storage, so it
 * means "synced during this visit". If that first sync fails (no signal, or the household
 * is gone, which the engine also reports as offline), we can't know, and we don't add:
 * items queued in a Safari tab opened from a link may never be sent (ADR-0010).
 */
export function listCheck(snapshot: SyncSnapshot): ListCheck {
  // Offline at any point means no Add, not only before the first sync: the risk is the
  // same either way, an item queued in a tab that may never send it.
  if (snapshot.status === 'offline') return 'unchecked';
  return snapshot.lastSyncedAt !== null ? 'checked' : 'checking';
}

export type AddOutcome = 'sending' | 'offline' | 'synced' | 'missing';

/**
 * What to say after Add. "Synced" needs every item this Add created to be confirmed by
 * the server, by id. An empty queue isn't proof (the engine drops a change the server
 * refuses, and the next poll still succeeds), and neither is a name match (it could be
 * an older, checked-off item of the same name).
 *
 * `wasSynced` latches it: once confirmed, the other phone checking off, renaming or
 * deleting an item doesn't turn "Synced" into a claim that it never arrived.
 */
export function addOutcome(
  snapshot: SyncSnapshot,
  ids: readonly string[],
  wasSynced = false,
): AddOutcome {
  if (wasSynced || allConfirmed(ids, snapshot.items)) return 'synced';
  if (snapshot.status === 'offline') return 'offline';
  if (snapshot.pendingCount > 0) return 'sending';
  return 'missing';
}

/** The latch as a pure step, so it can be tested without rendering. */
export function nextOutcome(
  previous: AddOutcome | null,
  snapshot: SyncSnapshot,
  ids: readonly string[],
): AddOutcome {
  return addOutcome(snapshot, ids, previous === 'synced');
}

const items = (n: number) => `${n} ${n === 1 ? 'item' : 'items'}`;

const OUTCOME_LEAD: Record<AddOutcome, (n: number) => string> = {
  sending: (n) => `Adding ${items(n)}`,
  offline: (n) => `Adding ${items(n)}`,
  synced: (n) => `Added ${items(n)}`,
  missing: () => 'Not all added',
};

const OUTCOME_TEXT: Record<AddOutcome, string> = {
  sending: 'Sending to the list. Keep this open a moment.',
  offline: 'No signal yet. Keep this page open until it says synced.',
  synced: 'Synced. They’re on the list.',
  missing: 'Some didn’t reach the list. Open the link again to try again.',
};

interface Props {
  request: AddRequest;
  snapshot: SyncSnapshot;
  /** The live snapshot, read again at the tap (ADR-0010: recomputed at the tap). */
  getSnapshot?: () => SyncSnapshot;
  /** Adds the names and returns the new items' ids. */
  onAdd: (names: string[]) => string[];
  onClose: () => void;
}

export function AddFromLink({ request, snapshot, getSnapshot, onAdd, onClose }: Props) {
  // Frozen at the tap: once they're added, the live list would call them "already listed".
  const [added, setAdded] = useState<string[] | null>(null);
  const synced = useRef(false);

  if (added !== null) {
    // No test covers these two lines, which keep "Synced" on screen once it has shown:
    // nextOutcome is tested, but not that the panel remembers. That needs a DOM test setup,
    // a new dependency. If you change this panel, add one.
    const outcome = nextOutcome(synced.current ? 'synced' : null, snapshot, added);
    synced.current = outcome === 'synced';
    return (
      <div className="install linkadd" role="status">
        <p className="install__lead">{OUTCOME_LEAD[outcome](added.length)}</p>
        <p className="install__note">
          {/* Opened from a link, this is often a Safari tab, whose queue only drains
              while that tab is open. So say plainly when closing it would strand them. */}
          {OUTCOME_TEXT[outcome]}
        </p>
        <button className="install__dismiss" type="button" onClick={onClose}>
          Done
        </button>
      </div>
    );
  }

  const check = listCheck(snapshot);
  // Recomputed on every render from the live snapshot, so the tap uses the latest list.
  const plan =
    check === 'checked'
      ? planAdd(request.items, snapshot.items)
      : { toAdd: request.items, alreadyListed: [] };
  const canAdd = check === 'checked' && plan.toAdd.length > 0;
  const listed = new Set(plan.alreadyListed);

  return (
    <div className="install linkadd">
      <p className="install__lead">Add these to the list?</p>
      {request.from && <p className="linkadd__from">From: {request.from}</p>}
      <ul className="linkadd__items">
        {request.items.map((name) => (
          <li key={name} className={listed.has(name) ? 'linkadd__item--listed' : undefined}>
            {name}
            {listed.has(name) && <span className="linkadd__tag"> already on the list</span>}
          </li>
        ))}
      </ul>
      {check === 'checking' && <p className="install__note">Checking your list…</p>}
      {check === 'unchecked' && (
        <p className="install__note">
          Can’t reach the list yet. This will be ready when you have signal.
        </p>
      )}
      <div className="linkadd__buttons">
        {check !== 'unchecked' && (
          <button
            className="addbar__button"
            type="button"
            disabled={!canAdd}
            onClick={() => {
              const now = getSnapshot?.() ?? snapshot;
              if (listCheck(now) !== 'checked') return;
              const fresh = planAdd(request.items, now.items).toAdd;
              if (fresh.length === 0) return;
              setAdded(onAdd(fresh));
            }}
          >
            {check === 'checked' && plan.toAdd.length === 0
              ? 'All on the list'
              : `Add ${plan.toAdd.length}`}
          </button>
        )}
        <button className="install__dismiss" type="button" onClick={onClose}>
          Cancel
        </button>
      </div>
    </div>
  );
}
