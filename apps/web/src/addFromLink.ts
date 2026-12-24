/**
 * Items handed to us in a link (ADR-0010).
 *
 * A page that can't call our API (a claude.ai artifact can't call any other host) can
 * still link to the list with items in the fragment:
 *
 *   /h/<token>#add=rolled+oats&add=chia+seeds&from=Overnight+oats
 *
 * The fragment, not the query string, because a browser never sends the fragment to the
 * server, so the items stay out of request logs. Everything here is pure so the rules can
 * be tested without a browser.
 */

import { normalize, type Item } from '@grocery/shared';

/** Enough for any recipe; a link asking for more is cut down, not refused. */
export const MAX_LINK_ITEMS = 30;
/** In code points. An emoji can count as 2 toward `MAX_NAME_LENGTH`, so keep this at half of it or less. */
export const MAX_ITEM_LENGTH = 100;

export interface AddRequest {
  items: string[];
  /** Only labels the confirm panel. */
  from: string | null;
}

/** Read an `#add=...` fragment. Null when the fragment asks to add nothing. */
export function parseAddFragment(hash: string): AddRequest | null {
  const params = new URLSearchParams(hash.replace(/^#/, ''));
  const items: string[] = [];
  const seen = new Set<string>();
  for (const raw of params.getAll('add')) {
    const name = clip(raw);
    if (!name) continue;
    const key = matchKey(name);
    if (seen.has(key)) continue;
    seen.add(key);
    items.push(name);
    if (items.length === MAX_LINK_ITEMS) break;
  }
  if (items.length === 0) return null;
  const from = clip(params.get('from') ?? '') || null;
  return { items, from };
}

/** Trim and cut to the limit, by code point so an emoji is never split in half. */
function clip(raw: string): string {
  return Array.from(raw.trim()).slice(0, MAX_ITEM_LENGTH).join('').trim();
}

/**
 * What makes two names "the same item".
 *
 * `normalize` (the categorization matching) strips everything outside a-z and 0-9, so
 * "豆腐" and "茄子" both become "". Treating those as equal would call distinct items
 * repeats, so a name that normalizes to nothing only matches its own exact text.
 */
function matchKey(name: string): string {
  return normalize(name) || `exact:${name}`;
}

export interface AddPlan {
  toAdd: string[];
  /** Already on the list and not checked off, so adding would make a second line. */
  alreadyListed: string[];
}

/**
 * Split requested items into the ones to add and the ones already waiting on the list.
 *
 * `listed` must be a list we trust (ADR-0010: only after this visit's first sync), and
 * the caller recomputes this on every render, since polling keeps changing it. A
 * checked-off item doesn't count: it was bought, and the recipe needs it again.
 */
export function planAdd(requested: readonly string[], listed: readonly Item[]): AddPlan {
  const open = new Set(listed.filter((item) => !item.checked).map((item) => matchKey(item.name)));
  const plan: AddPlan = { toAdd: [], alreadyListed: [] };
  for (const name of requested) {
    (open.has(matchKey(name)) ? plan.alreadyListed : plan.toAdd).push(name);
  }
  return plan;
}

/**
 * Whether the server has confirmed every item an Add created.
 *
 * By id, not by name: a recipe re-adds an item whose only match is checked off, so a
 * name match could be the old item while the new one was rejected. An item the server
 * has written carries its revision (> 0); a local replay of an unsent add has 0. An
 * empty list is never "confirmed", so an Add of nothing can't read as synced.
 */
export function allConfirmed(ids: readonly string[], listed: readonly Item[]): boolean {
  const confirmed = new Set(listed.filter((item) => item.revision > 0).map((item) => item.id));
  return ids.length > 0 && ids.every((id) => confirmed.has(id));
}
