Tier: Running
What runs: live app on Cloudflare for two users.

# Status

## Waiting on Lauren

## In progress

Lauren OK'd these on 2026-12-24, with Claude merging each PR once `qa-peer` passes it and CI is green.

1. Send the security headers on page loads too, so other sites can't frame the app. PR #32 open, `qa-peer` checking.
2. Fix two old bugs in `flush()`, in one PR: a 200 with the wrong JSON loses the changes just sent, and cleared items reappear briefly when a clear is sent again after a lost reply. PR #33 open, `qa-peer` checking.
3. Change "shop" to "store" in the app's wording (ADR-0008 is accepted, so it stays as it is), and move the add-from-link test note below into the code beside the lines it covers. PR #34 open, `qa-peer` checking.

## Ready

- Add-from-link panel: no test covers the panel's two lines that keep "Synced" once shown (needs a DOM test setup such as jsdom, a new dev dependency; Lauren's call).

## Done

- 2026-12-24: PR #31 merged and deployed: "Clear checked" deletes only the items it was tapped for, so sending it twice can't delete others checked since. Lauren accepted the rare case left (an item unchecked and checked again before the clear arrives) and confirmed both phones say "Synced".
- 2026-12-24: PR #30 merged and deployed: item names stop at the 200 characters the API accepts, in the add bar and the rename field. Lauren confirmed the phone says "Synced".
- 2026-12-23: PR #29 merged and deployed: a refused request no longer throws away unsynced changes. Only a change the API can never accept is dropped, and a box names it until someone taps OK. Lauren confirmed both phones say "Synced".
- 2026-12-23: PR #28 merged and deployed: the icon opens the list again when the phone has lost its saved copy ("Response served by service worker has redirections"). Checked on the live site in desktop Edge, and Lauren confirmed on the iPhone that the list opens and says "Synced".
- 2026-12-19: Security PR #27 merged: `npm audit fix` cleared 1 critical and 3 high (wrangler, miniflare, ws, vite). 4 moderates left in vite-plugin-pwa; they wait for an upstream fix. Dependabot #26 closed as covered.
