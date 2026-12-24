/**
 * Says when a change could not be saved and never will be.
 *
 * The status line goes back to "Synced" once the bad change is out of the queue, which is
 * true but would hide the loss. So this stays until it is tapped away, even if the app is
 * closed first.
 */

import type { DroppedChange } from '../sync/storage.js';

/** Enough to recognize an item by. The names refused today are the very long ones. */
const MAX_SHOWN = 40;

export function DroppedNotice({
  dropped,
  onDismiss,
}: {
  dropped: DroppedChange[];
  onDismiss: () => void;
}) {
  if (dropped.length === 0) return null;
  return (
    <div className="install dropped" role="alert">
      {dropped.map((change) => (
        <p className="dropped__line" key={`${change.kind}:${change.name}`}>
          {describe(change)}
        </p>
      ))}
      <button className="install__dismiss" type="button" onClick={onDismiss}>
        OK
      </button>
    </div>
  );
}

function describe({ kind, name }: DroppedChange): string {
  if (name === null) return 'A change couldn’t be saved. Please try it again.';
  return kind === 'item'
    ? `“${shorten(name)}” couldn’t be saved. Please add it again.`
    : `A change to “${shorten(name)}” couldn’t be saved. Please try it again.`;
}

function shorten(name: string): string {
  const characters = Array.from(name);
  if (characters.length <= MAX_SHOWN) return name;
  return `${characters.slice(0, MAX_SHOWN).join('').trimEnd()}…`;
}
