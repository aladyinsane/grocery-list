Tier: Running
What runs: live app on Cloudflare for two users.

# Status

## Waiting on Lauren

## In progress

## Ready

- Send the security headers on page loads too: `apps/api/src/http.ts` says they are on every response, but opening `/h/<token>` skips the Worker, so nothing stops another site from framing the app (found in the PR #28 check).
- Add-from-link panel: no test covers the panel's two lines that keep "Synced" once shown (needs a DOM test setup such as jsdom, a new dev dependency; Lauren's call).
- UI copy and ADR-0008 still say "shop" (InstallHelp "works in the shop", ADR-0008 "walk a shop"); American usage is "store". ADR-0008 is accepted, so only the UI copy can change.
- Check that `items` is a list before removing sent changes from the queue in `flush()`: a 200 with the wrong JSON loses the batch (older bug, very unlikely, found in the PR 29 check).
- Stop cleared items from reappearing briefly when a clear is sent again after a lost reply: `flush()` shows the old list until the next poll (older bug, found in the PR 31 check).

## Done

- 2026-12-24: PR #31 merged and deployed: "Clear checked" deletes only the items it was tapped for, so sending it twice can't delete others checked since. Lauren accepted the rare case left (an item unchecked and checked again before the clear arrives) and confirmed both phones say "Synced".
- 2026-12-24: PR #30 merged and deployed: item names stop at the 200 characters the API accepts, in the add bar and the rename field. Lauren confirmed the phone says "Synced".
- 2026-12-23: PR #29 merged and deployed: a refused request no longer throws away unsynced changes. Only a change the API can never accept is dropped, and a box names it until someone taps OK. Lauren confirmed both phones say "Synced".
- 2026-12-23: PR #28 merged and deployed: the icon opens the list again when the phone has lost its saved copy ("Response served by service worker has redirections"). Checked on the live site in desktop Edge, and Lauren confirmed on the iPhone that the list opens and says "Synced".
- 2026-12-19: Security PR #27 merged: `npm audit fix` cleared 1 critical and 3 high (wrangler, miniflare, ws, vite). 4 moderates left in vite-plugin-pwa; they wait for an upstream fix. Dependabot #26 closed as covered.
