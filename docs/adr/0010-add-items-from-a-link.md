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
- **[Principle 3](../PRINCIPLES.md), two taps to add an item.** Its point is that nothing
  needs explaining. One more tap is fine. A setting, a code, or a second thing to install
  is not.
- **[Principle 4](../PRINCIPLES.md), offline is normal.** Every action should work
  offline. When it collides with principle 1, the lower number wins.
- **The token is in the URL** (ADR-0004), so any link that opens the list carries it.
  ADR-0004 also requires that the token never reaches server logs or a third party.
- **On iPhone, a link opens Safari (or an app's in-app browser), not the home-screen
  app.** iOS doesn't route links into an installed web app. Each of those keeps its own
  storage, separate from the home-screen app's. A Safari tab opened from a link usually
  has no cache, and its queue of unsent changes only drains while that tab, or another
  visit to the list in the same browser, is open with signal. Safari also clears a site's
  script-written storage after 7 days of browser use without visiting it.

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
  the item names stay out of request logs. (The token is in the path either way, as it
  always has been; ADR-0004's `Referrer-Policy: no-referrer` is already set.)
- Limits: at most 30 items; each is trimmed and cut to 100 characters, counted as code
  points so an emoji is never split (the server allows 200, so a link can never make a
  request the server rejects). An item empty after
  trimming is dropped. A repeat is dropped when its `normalize` result (from
  `packages/shared`, the matching categorization uses) is non-empty and equal to an
  earlier one's; a name that normalizes to nothing ("豆腐") is only a repeat of the exact
  same text. Extra items past 30 are dropped, and the confirm screen shows exactly what
  it will add.
- Which items to send is the sending page's job. For the recipe page that means plain
  item names and no pantry staples; this app adds what the link lists.

### When the page opens

1. On load, the app reads the fragment (without its leading `#`) into state before
   anything clears it, keeps the items in memory, and **immediately** replaces the URL
   with `location.pathname` using `history.replaceState`. The path keeps
   the token, which is what the app reads (`tokenFromLocation`). Clearing it at once
   means a reload, a restored tab, or an Add to Home Screen from this tab can't capture
   the items.
   A link into a tab that already has the list open changes only the fragment, with no
   reload, so the app also reads it on `hashchange`. A fragment on a path with no token
   (the landing page) is ignored, and so is one with no valid items: no panel.
2. While the panel is showing, the "Put this on your home screen" banner is not shown.
   It would be showing to someone who has usually installed already, from another
   browser.

### The confirm screen

1. A panel above the list: **"Add these to the list?"**, the items, and **Add** and
   **Cancel**.
2. **Until this visit's first sync succeeds**, the panel says "Checking your list…" and
   Add is disabled. A cached list from an earlier visit isn't trusted for this. In the
   engine's terms: synced means `lastSyncedAt` is set (it lives in memory only, starts
   empty each visit, and is set only by a successful sync).
3. **If a sync fails** (the engine reports offline while `lastSyncedAt` is
   still empty: no signal, or the household no longer exists), the panel says it can't
   reach the list yet and that it will be ready when there's signal. **It offers no Add.**
   An item queued in a Safari tab with no signal is an item that may never reach the
   other phone. The same holds if signal drops later while the panel is open: whenever
   the engine reports offline, there is no Add. The engine keeps polling, so when a later
   sync succeeds the panel moves on to step 4 by itself. There is no extra timeout: a stalled request shows "Checking"
   until the browser gives up on it.
4. Once synced, items already on the list and not checked off are marked "already on the
   list" and not added. A checked-off item doesn't count: it was bought. Matching uses
   `normalize`, against the current snapshot (server plus unsent local changes), and is
   **recomputed on every render and again at the tap**, since polling keeps running. A
   name that normalizes to nothing matches only the exact same text.
5. **Add** calls the existing `addItem` for each remaining item, so each gets its own id
   and category on the device, exactly as if typed (ADR-0005, ADR-0008). The panel then
   says "Adding N items" (N counted at the tap, before the list updates) and, until the
   queue is empty, to keep the page open. It says "Added N items… Synced" only when the server has
   confirmed every item this Add created, checked by id: `addItem` returns the new id,
   and an item the server has written carries a revision above 0. Neither an empty queue
   (the engine drops a batch the server rejects, and the next poll still succeeds) nor a
   name match (it could be an older, checked-off item of the same name) is proof. Once
   confirmed it stays "Synced", even if the other phone then checks off or deletes an
   item. If the queue is empty, the app is online, and an item isn't confirmed, the panel
   says some didn't reach the list and to open the link again.
6. If all the items are already listed, there is nothing to add, and the panel says so.
7. A second link while the panel is open (even the same link) gets a fresh panel.

No server change. No new API route, no new mutation, no new table. The one change
outside the panel: `addItem` returns the id it created.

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
  ever shared wider, revoke as ADR-0004 says: a new household with the items moved over,
  and the new link in that page.
- **Adding needs signal, which gives up principle 4 for this one action.** In a store with
  no signal, the button can't be used. That is the price of never queuing into a browser
  tab that might not open again; principle 1 outranks principle 4.
- **There is still a short window.** If signal drops between Add and the send, the items
  wait in that tab's queue. The panel says to keep it open, but a person can close it.
- **On iPhone it opens in Safari, not the installed app.** It works and the items sync,
  but it's a different window than the one people are used to.
- **First open in a fresh browser has no cache**, so the confirm waits a moment.
- **A fresh browser has less category history.** Its first sync returns every live item,
  checked ones included, so most corrections come with it. Corrections on items already
  cleared (tombstones) don't, as ADR-0008 already accepts for a rebuilt replica.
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

Reserved for Siri (ADR-0002, and the planned ADR-0007). It would need a request from the recipe page,
which is the thing we can't make.

### Copy to clipboard and paste

The recipe page copies the item names, and you paste into the add bar. No change here,
but the add bar takes one item per submit, so a pasted list of six becomes one item named
with all six. Fixing that is a bigger change than this one.
