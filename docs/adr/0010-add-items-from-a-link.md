# ADR-0010: Add items from a link

**Status:** Proposed
**Date:** 2026-12-12

## Context

We have a second app, a weekly page with toddler recipes on it. Each recipe needs a few
things from the store, and today they get typed into this list by hand, one at a time, from
a page that already knows exactly what they are. The ask is a button on each recipe: "Add
all to grocery list."

The obvious build is for that page to call our API. It can't. The page is a claude.ai
artifact, and claude.ai's content security policy blocks a page from making requests to
any other host. Even if it didn't, our API deliberately has no CORS (ADR-0003: one origin,
no CORS). What an artifact page *can* do is open a plain link.

The constraints that shape it:

- **[Principle 1](../PRINCIPLES.md), sync reliability.** An item added must reach both
  phones. Whatever adds it has to go through the same queue and mutations as a typed item.
- **[Principle 2](../PRINCIPLES.md), never lie about state.** "Skip what's already on the
  list" is only true if we know what's on the list.
- **[Principle 3](../PRINCIPLES.md), nothing to learn.** One more tap is fine. A setting,
  a code, or a second thing to install is not.
- **The token is in the URL** (ADR-0004), so any link that opens the list carries it.
  ADR-0004 also requires that the token never reaches server logs or a third party.
- **On iPhone, a link opens Safari (or an app's in-app browser), not the home-screen
  app.** iOS doesn't route links into an installed web app. Each of those keeps its own
  storage, separate from the home-screen app's. A Safari tab opened from a link usually
  has no cache, and its queue of unsent changes only drains while that tab, or another
  visit to the list in the same browser, is open with signal. Safari may also clear a
  site's storage after a few weeks unused.

## Decision

We will accept a list of items in the **URL fragment** of the household link, and show a
**confirm screen** that adds them only once this visit has reached the server.

### The link

```
https://groceries.laurenchaplinski.com/h/<token>#add=rolled+oats&add=chia+seeds&from=Overnight+oats
```

- The fragment is parsed with `URLSearchParams`, and the sender should build it the same
  way, so `&`, `#` and `+` in a name survive. Each `add` is one item, in order. `from` is
  optional and only labels the confirm screen ("From: Overnight oats"). Both are shown as
  plain text, never as HTML.
- **Fragment, not query string.** A browser never sends the fragment to the server, so
  items stay out of request logs, which keeps to ADR-0004's "never in server logs"; the
  `Referrer-Policy: no-referrer` it requires is already set.
- Limits: at most 30 items; each is trimmed and cut to 100 characters (the server allows
  200, so a link can never make a request the server rejects). An item empty after
  trimming is dropped. A repeat is dropped when its `normalize` result (from
  `packages/shared`, the matching categorization uses) is non-empty and equal to an
  earlier one's; a name that normalizes to nothing ("豆腐") is only a repeat of the exact
  same text. Extra items past 30 are dropped, and the confirm screen shows exactly what
  it will add.

### When the page opens

1. The app reads the fragment once, keeps the items in memory, and **immediately**
   replaces the URL with `location.pathname` using `history.replaceState`. The path keeps
   the token, which is what the app reads (`tokenFromLocation`). Clearing it at once
   means a reload, a restored tab, or an Add to Home Screen from this tab can't capture
   the items.
2. While the panel is showing, the "Put this on your home screen" banner is not shown.
   It would be showing to someone who has usually installed already, from another
   browser.

### The confirm screen

1. A panel above the list: **"Add these to the list?"**, the items, and **Add** and
   **Cancel**.
2. **Until this visit's first sync succeeds**, the panel says "Checking your list…" and
   Add is disabled. A cached list from an earlier visit isn't trusted for this.
3. **If that sync fails** (no signal, or the household no longer exists), the panel says
   it can't reach the list and to open the link again with signal. **It offers no Add.**
   An item queued in a Safari tab with no signal is an item that may never reach the
   other phone.
4. Once synced, items already on the list and not checked off are marked "already on the
   list" and not added. A checked-off item doesn't count: it was bought. Matching uses
   `normalize`, against the current snapshot (server plus unsent local changes), and is
   **recomputed on every render and again at the tap**, since polling keeps running. A
   name that normalizes to nothing never matches.
5. **Add** calls the existing `addItem` for each remaining item, so each gets its own id
   and category on the device, exactly as if typed (ADR-0005, ADR-0008). The panel then
   says "Added N items" and, until the queue is empty, to keep the page open; it says
   "Synced" when they've reached the server.
6. If all the items are already listed, there is nothing to add, and the panel says so.

No server change. No new API route, no new mutation, no new table.

## Consequences

**Good:**

- The recipe page needs nothing but a link.
- Every added item travels the path typed items already travel.
- No server, schema, or protocol change, so nothing to migrate and nothing new to break
  on the other phone.

**Bad, or merely different:**

- **The household link now lives in a page hosted by a third party.** The recipe page is a
  claude.ai artifact, so the token sits in content claude.ai stores and serves, readable by
  anyone that page is shared with. ADR-0004 kept the URL away from anything that could
  observe it; this knowingly relaxes that, for this one page, under the same threat model
  (it's a grocery list). The token stays out of that app's repository. If the page were
  ever shared wider, revoke as ADR-0004 says: a new household, and a new link in that page.
- **Adding needs signal.** In a store with no signal, the button can't be used. That is
  the price of never queuing into a browser tab that might not open again.
- **There is still a short window.** If signal drops between Add and the send, the items
  wait in that tab's queue. The panel says to keep it open, but a person can close it.
- **On iPhone it opens in Safari, not the installed app.** It works and the items sync,
  but it's a different window than the one people are used to.
- **First open in a fresh browser has no cache**, so the confirm waits a moment.
- **A fresh browser has no category history.** Corrections remembered on the phones
  (ADR-0008) aren't in a new Safari tab's replica, so a corrected item can land in its
  dictionary aisle until it's corrected again.
- **Anyone holding the link can edit the fragment.** Anyone holding the link could already
  add anything, so this gives them nothing new.
- **Roadmap.** "Recipe → list" (paste any recipe) stays on the roadmap. This only covers
  pages that build the link themselves.

## Alternatives considered

### The recipe page calls the API directly

One tap, no confirm screen. Ruled out by the artifact host's content security policy,
which blocks requests to other hosts. Working around it would also mean CORS on our API,
which ADR-0003 rejected.

### Add anyway when the first sync fails

The person tapped the button, so honor it, and let it sync later. Rejected: in a Safari
tab opened from a link, "later" means "next time this browser opens the list with
signal", which may be never, and Safari can clear the storage first. That is a list that's
quietly wrong (principle 1 outranks the extra trip).

### Clear the fragment only after Add or Cancel

Simpler, but while the panel is open, Add to Home Screen would bookmark the fragment, and
the icon would offer the same items on every launch.

### A query string instead of a fragment

`?add=...` is easier to read, but the server sees it, and it lands in Cloudflare's request
logs. The server has no use for it, since the client does the adding.

### Add without a confirm screen

Saves a tap, but a link can be opened by accident or by a restored tab, and an unasked
batch of items is a list that's quietly wrong. The confirm also gives "already on the
list" somewhere to be shown.

### A new `/api/quick-add`-style endpoint

Reserved for Siri (ADR-0002, ADR-0007). It would need a request from the recipe page,
which is the thing we can't make.

### Copy to clipboard and paste

The recipe page copies the item names, and you paste into the add bar. No change here,
but the add bar takes one item per submit, so a pasted list of six becomes one item named
with all six. Fixing that is a bigger change than this one.
