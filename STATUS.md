Tier: Running
What runs: live app on Cloudflare for two users.

# Status

## Waiting on Lauren

## In progress

- Stop the app from silently throwing away unsynced changes. In `syncNow` (`apps/web/src/sync/engine.ts`), any 4xx except 404 empties the whole queue; the next good sync then says "Synced". A 403 or 429 from Cloudflare would do it. So would an item name over 200 characters, which the API refuses and the app doesn't limit. Steps (Lauren OK'd 2026-12-23, with the message in a box under the status line):
  1. Done 2026-12-23 (every new test fails on the old code). Write the failing tests in `apps/web/test/engine.test.ts`, in a worktree: 403, 408 and 429 keep the queue; one bad change among good ones; a failed fetch. Check: they fail on today's code, which proves the bug.
  2. Done 2026-12-23. Fix the engine. Only the API's own "malformed mutation" 400 can drop a change; the batch is split until the bad change is alone, and only that one goes. Everything else keeps the queue and retries. Write what changed and why in `apps/web/README.md`, since accepted ADRs are not edited. Check: the new tests pass.
  3. Done 2026-12-23, Lauren OKd the screenshots. Show the "dropped" message in a box under the status line. It stays until dismissed, even if the app is closed. Check: Lauren looks at a screenshot at phone size.
  4. Under way: the local two-device check passed and PR 29 is open; `qa-peer` found no blockers, and its doc and comment fixes are in. Check: the PR says what qa-peer found and what was fixed.
  5. Lauren merges, which deploys. Check: the live app says "Synced" on both phones.

## Ready

- Send the security headers on page loads too: `apps/api/src/http.ts` says they are on every response, but opening `/h/<token>` skips the Worker, so nothing stops another site from framing the app (found in the PR #28 check).
- Add-from-link panel: no test covers the panel's two lines that keep "Synced" once shown (needs a DOM test setup such as jsdom, a new dev dependency; Lauren's call).
- UI copy and ADR-0008 still say "shop" (InstallHelp "works in the shop", ADR-0008 "walk a shop"); American usage is "store". ADR-0008 is accepted, so only the UI copy can change.
- Limit item names to 200 characters in the add bar and the rename field: the API refuses longer ones, so today they can never be saved. This also closes an edge case in PR 29: a too-long item renamed to a short name before it syncs is still dropped, and the message shows the old name.
- Make "Clear checked" safe to resend: if the reply to a batch is lost, sending it again can delete items checked after the clear (older bug, reproduced in the PR 29 check).
- Check that `items` is a list before removing sent changes from the queue in `flush()`: a 200 with the wrong JSON loses the batch (older bug, very unlikely, found in the PR 29 check).

## Done

- 2026-12-23: PR #28 merged and deployed: the icon opens the list again when the phone has lost its saved copy ("Response served by service worker has redirections"). Checked on the live site in desktop Edge, and Lauren confirmed on the iPhone that the list opens and says "Synced".
- 2026-12-19: Security PR #27 merged: `npm audit fix` cleared 1 critical and 3 high (wrangler, miniflare, ws, vite). 4 moderates left in vite-plugin-pwa; they wait for an upstream fix. Dependabot #26 closed as covered.
