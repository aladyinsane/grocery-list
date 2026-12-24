Tier: Running
What runs: live app on Cloudflare for two users.

# Status

## Waiting on Lauren

- Say yes to merging PR #35, which deploys the live app. It ignores a bad poll reply, and reads the household and its items together. `qa-peer` passed it and CI is green.

## In progress

## Ready

- Decide whether to stop a deleted item from coming back in one very rare case: a phone's add is saved but the reply is lost, the other phone deletes the item, and the first phone stays offline over 30 days before sending the add again. Older than PR #35, where `qa-peer` found it.

## Done

- 2026-12-24: PR #33 merged and deployed: a 200 that isn't from our API no longer loses changes, and changes sent again after a lost reply no longer flicker. The first check found a deleted item could stay in a second tab; fixed before merging. Lauren confirmed both phones say "Synced" with PRs #32, #33 and #34 live.
- 2026-12-24: PR #34 merged and deployed: the app and docs say "store" instead of "shop". The note about the add-from-link panel's untested lines is now a comment beside them in `AddFromLink.tsx`.
- 2026-12-24: PR #32 merged and deployed: page loads carry the security headers, so other sites can't frame the app. Checked on the live site.
- 2026-12-24: PR #31 merged and deployed: "Clear checked" deletes only the items it was tapped for, so sending it twice can't delete others checked since. Lauren accepted the rare case left (an item unchecked and checked again before the clear arrives) and confirmed both phones say "Synced".
- 2026-12-24: PR #30 merged and deployed: item names stop at the 200 characters the API accepts, in the add bar and the rename field. Lauren confirmed the phone says "Synced".
- 2026-12-23: PR #29 merged and deployed: a refused request no longer throws away unsynced changes. Only a change the API can never accept is dropped, and a box names it until someone taps OK. Lauren confirmed both phones say "Synced".
- 2026-12-23: PR #28 merged and deployed: the icon opens the list again when the phone has lost its saved copy ("Response served by service worker has redirections"). Checked on the live site in desktop Edge, and Lauren confirmed on the iPhone that the list opens and says "Synced".
- 2026-12-19: Security PR #27 merged: `npm audit fix` cleared 1 critical and 3 high (wrangler, miniflare, ws, vite). 4 moderates left in vite-plugin-pwa; they wait for an upstream fix. Dependabot #26 closed as covered.
