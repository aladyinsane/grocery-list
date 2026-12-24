Tier: Running
What runs: live app on Cloudflare for two users.

# Status

## Waiting on Lauren

- Open the app on both phones and check that each says "Synced" (PRs #32, #33 and #34 are live).

## In progress

## Ready

- Check that a poll's reply has a revision and a list of items before saving it (`fetchChanges` in `client.ts`). A bad one could make the app drop its saved queue at the next open. Our API never sends one; found by `qa-peer` on PR #33.
- Read the household and its items in one `db.batch()` in `/api/list`. If another phone's write lands between the two reads and purges a delete over 30 days old that this phone never saw, the deleted item stays on its screen. Very rare and older than PR #33, where `qa-peer` found it.

## Done

- 2026-12-24: PR #33 merged and deployed: a 200 that isn't from our API no longer loses changes, and changes sent again after a lost reply no longer flicker. The first check found a deleted item could stay in a second tab; fixed before merging.
- 2026-12-24: PR #34 merged and deployed: the app and docs say "store" instead of "shop". The note about the add-from-link panel's untested lines is now a comment beside them in `AddFromLink.tsx`.
- 2026-12-24: PR #32 merged and deployed: page loads carry the security headers, so other sites can't frame the app. Checked on the live site.
- 2026-12-24: PR #31 merged and deployed: "Clear checked" deletes only the items it was tapped for, so sending it twice can't delete others checked since. Lauren accepted the rare case left (an item unchecked and checked again before the clear arrives) and confirmed both phones say "Synced".
- 2026-12-24: PR #30 merged and deployed: item names stop at the 200 characters the API accepts, in the add bar and the rename field. Lauren confirmed the phone says "Synced".
- 2026-12-23: PR #29 merged and deployed: a refused request no longer throws away unsynced changes. Only a change the API can never accept is dropped, and a box names it until someone taps OK. Lauren confirmed both phones say "Synced".
- 2026-12-23: PR #28 merged and deployed: the icon opens the list again when the phone has lost its saved copy ("Response served by service worker has redirections"). Checked on the live site in desktop Edge, and Lauren confirmed on the iPhone that the list opens and says "Synced".
- 2026-12-19: Security PR #27 merged: `npm audit fix` cleared 1 critical and 3 high (wrangler, miniflare, ws, vite). 4 moderates left in vite-plugin-pwa; they wait for an upstream fix. Dependabot #26 closed as covered.
