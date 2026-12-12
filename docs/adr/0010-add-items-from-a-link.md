# ADR-0010: Add items from a link

**Status:** Proposed
**Date:** 2026-12-12

## Context

We have a second app, a weekly page with toddler recipes on it. Each recipe needs a few
things from the shop, and today they get typed into this list by hand, one at a time, from
a page that already knows exactly what they are. The ask is a button on each recipe: "Add
all to grocery list."

The obvious build is for that page to call our API. It can't. The page is a claude.ai
artifact, and claude.ai's content security policy blocks a page from making requests to
any other host. Even if it didn't, our API deliberately has no CORS (ADR-0003: one origin,
no CORS), and the page would need to hold the household token and send it from someone
else's origin.

What an artifact page *can* do is link somewhere. So whatever we build, the other page's
side of it is a plain link, and this app has to do the work when the link is opened.

The constraints that shape it:

- **[Principle 1](../PRINCIPLES.md), sync reliability.** Items added this way must go
  through the same queue and the same mutations as a typed item. No second write path.
- **[Principle 2](../PRINCIPLES.md), never lie about state.** "Skip what's already on the
  list" is only true if we know what's on the list. On a phone opening the list in a fresh
  browser, we don't, until the first sync finishes.
- **[Principle 3](../PRINCIPLES.md), nothing to learn.** One more tap is fine. A setting,
  a code, or a second link to install is not.
- **The token is already in the URL** (ADR-0004), so the link has to carry it anyway.
  Whatever else rides in the link must not leak to the server's logs or to a referrer.
- **On iPhone, a link opens Safari, not the home-screen app.** iOS doesn't route links
  into an installed web app. Safari keeps its own storage, so the list opens there with no
  cache on the first visit.

## Decision

We will accept a list of items in the **URL fragment** of the household link, and show a
**confirm screen** before adding anything.

### The link

```
https://groceries.laurenchaplinski.com/h/<token>#add=rolled+oats&add=chia+seeds&from=Overnight+oats
```

- The fragment is parsed with `URLSearchParams`. Each `add` is one item, in order.
  `from` is optional and only labels the confirm screen ("From: Overnight oats").
- **Fragment, not query string.** A browser never sends the fragment to the server, so
  items don't reach request logs, and `Referrer-Policy: no-referrer` (already set) covers
  the rest. ADR-0004 refused tokens in query strings for the same reason.
- Limits: at most 30 items, each trimmed and at most 100 characters; empty names and repeats
  (same `normalize` result) are dropped. A link over the limits is cut down, not refused,
  and the confirm screen shows what it will actually add.

### The confirm screen

1. The app opens the list as usual and shows a panel above it: **"Add these to the list?"**
   with each item, and **Add** and **Cancel** buttons.
2. Items already on the list and not checked off are shown as "already on the list" and
   are not added. The check compares names with `normalize` from `packages/shared`, the
   same matching categorization uses, against the list including unsent local changes.
3. **The check waits for the first sync of this visit.** Until then the panel says
   "Checking your list…" and Add is disabled. If the sync fails (no signal), the panel says
   it couldn't check the list, and Add adds everything; the status line already says
   "Offline". It never claims an item is or isn't on the list from a cache it hasn't
   confirmed.
4. **Add** calls the existing `addItem` for each item, so every one gets its own id and
   category on the device, exactly as if typed (ADR-0005, ADR-0008). The panel then reads
   "Added 4 items" until they're synced, so nobody closes Safari with them still queued
   without being told.
5. Opening the panel (Add or Cancel) removes the fragment with `history.replaceState`, so
   a reload or a restored tab doesn't offer the same items again.

No server change. No new API route, no new mutation, no new table.

## Consequences

**Good:**

- The recipe page needs nothing but a link, so it works from any page that can link,
  including ones we don't control.
- Every added item travels the path typed items already travel, so the sync guarantees
  apply unchanged.
- No server, schema, or protocol change, so nothing to migrate and nothing new to break
  on the other phone.

**Bad, or merely different:**

- **The token is now in a second place.** Whatever page carries the button carries the
  household link. For the recipe page that's a private page only the two of us can open,
  and the link stays out of its repo (it lives in that app's untracked local config). If
  that page were ever shared wider, the list would be shared with it. Revocation is still
  ADR-0004's: a new household.
- **On iPhone it opens in Safari, not the installed app.** It works, and the items sync
  to both phones, but it's a different window than the one people are used to.
- **First open in Safari has no cache**, so the confirm waits a moment for the first sync.
- **The fragment can be edited by anyone holding the link.** Someone with the link could
  already add anything, so this gives them nothing new.

## Alternatives considered

### The recipe page calls the API directly

What we'd want if we could have it: one tap, no confirm screen. Ruled out by the artifact
host's content security policy, which blocks all requests to other hosts. Working around it
would also mean CORS on our API, which ADR-0003 rejected.

### A query string instead of a fragment

`?add=...` is easier to read in a URL bar, but the server sees it, and it lands in
Cloudflare's request logs. The server has no use for it, since the client does the adding.

### Add without a confirm screen

Saves a tap, but a link can be opened by accident, by a restored tab, or by a preview, and
an unasked-for batch of items on the list is a list that's quietly wrong. The confirm also
gives "already on the list" somewhere to be shown.

### A new `/api/quick-add`-style endpoint

Reserved for Siri (ADR-0002, ADR-0007). It would need a request from the recipe page,
which is the thing we can't make. And adding on the server would bypass client-side
categorization and the remembered corrections.

### Copy to clipboard and paste

The recipe page copies the item names, and you paste into the add bar. No change here at
all, but the add bar takes one item per submit, so a paste of six lines becomes one item
named with all six. Fixing that is a bigger change than this one.
