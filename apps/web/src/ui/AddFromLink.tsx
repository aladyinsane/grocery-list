/**
 * "Add these to the list?" -- items handed to us in a link (ADR-0010).
 *
 * Confirm first: a link can be opened by accident or by a restored tab, and an unasked
 * batch of items is a list that's quietly wrong. And only say "already on the list"
 * after this visit has synced: on a fresh Safari tab there is nothing cached, and
 * guessing would break principle 2.
 */

import { useState } from 'react';
import { planAdd, type AddRequest } from '../addFromLink.js';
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
  if (snapshot.lastSyncedAt !== null) return 'checked';
  return snapshot.status === 'offline' ? 'unchecked' : 'checking';
}

interface Props {
  request: AddRequest;
  snapshot: SyncSnapshot;
  onAdd: (names: string[]) => void;
  onClose: () => void;
}

export function AddFromLink({ request, snapshot, onAdd, onClose }: Props) {
  // Frozen at the tap: once they're added, the live list would call them "already listed".
  const [added, setAdded] = useState<number | null>(null);

  if (added !== null) {
    return (
      <div className="install linkadd" role="status">
        <p className="install__lead">
          Added {added} {added === 1 ? 'item' : 'items'}
        </p>
        <p className="install__note">
          {/* Opened from a link, this is often a Safari tab, whose queue only drains
              while that tab is open. So say plainly when closing it would strand them. */}
          {snapshot.pendingCount === 0
            ? 'Synced. They’re on the list.'
            : snapshot.status === 'offline'
              ? 'No signal yet. Keep this page open until it says synced.'
              : 'Sending to the list. Keep this open a moment.'}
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
        <button
          className="addbar__button"
          type="button"
          disabled={!canAdd}
          onClick={() => {
            onAdd(plan.toAdd);
            setAdded(plan.toAdd.length);
          }}
        >
          {check === 'checked' && plan.toAdd.length === 0
            ? 'All on the list'
            : `Add ${plan.toAdd.length}`}
        </button>
        <button className="install__dismiss" type="button" onClick={onClose}>
          Cancel
        </button>
      </div>
    </div>
  );
}
