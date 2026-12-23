Tier: Running
What runs: live app on Cloudflare for two users.

# Status

## Waiting on Lauren

- On your iPhone: tap the Groceries icon and check the list opens and says "Synced". Don't delete the icon first; unsynced changes exist only on the phone. If it still fails, send Claude a screenshot with the link cropped out.

## In progress

## Ready

- Send the security headers on page loads too: `apps/api/src/http.ts` says they are on every response, but opening `/h/<token>` skips the Worker, so nothing stops another site from framing the app (found in the PR #28 check).
- Stop the app from silently throwing away unsynced changes: in `syncNow` (`apps/web/src/sync/engine.ts`), any 4xx except 404 empties the queue, and the phone only says "Offline". A 403 or 429 from Cloudflare would lose real items. Keep the queue for errors that can pass, and say so when a change is dropped.
- Add-from-link panel: no test covers the panel's two lines that keep "Synced" once shown (needs a DOM test setup such as jsdom, a new dev dependency; Lauren's call).
- UI copy and ADR-0008 still say "shop" (InstallHelp "works in the shop", ADR-0008 "walk a shop"); American usage is "store". ADR-0008 is accepted, so only the UI copy can change.

## Done

- 2026-12-23: PR #28 merged and deployed: the icon opens the list again when the phone has lost its saved copy ("Response served by service worker has redirections"). Checked on the live site in desktop Edge, not on an iPhone.
- 2026-12-19: Security PR #27 merged: `npm audit fix` cleared 1 critical and 3 high (wrangler, miniflare, ws, vite). 4 moderates left in vite-plugin-pwa; they wait for an upstream fix. Dependabot #26 closed as covered.

- Add items from a link: ADR-0010 accepted (PR #24, merged by Lauren 2026-12-13); build merged as PR #25 and deployed 2026-12-13 (live bundle checked). Phone check comes with kid-helper PR #40.
