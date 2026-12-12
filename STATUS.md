Tier: Running
What runs: live app on Cloudflare for two users.

# Status

## Waiting on Lauren

- Read and accept ADR-0010 (PR #24), then merge it. Then retarget PR #25 to `main`, mark it ready, and merge (merging deploys). Your call in the ADR: the list link lives inside the kid-helper page, and adding needs signal.

## In progress

- Add items from a link (for kid-helper's "Add all to grocery list" button; Lauren OK'd 2026-12-12, defaults accepted: plain item names, skip items already on the list and unchecked, no pantry staples). Steps:
  1. ADR-0010, adding items from a link: PR #24, two fresh qa-peer rounds, fixes in. Check: Lauren reads and accepts it.
  2. Build: draft PR #25, stacked on #24, tested locally in a browser. Five fresh qa-peer rounds, all fixes in; one open point below. Check: open a test link on the phone, see the confirm screen, items land on both phones.
  3. kid-helper button: kid-helper PR #40.

## Ready

- PR #25: no test covers the panel's two lines that keep "Synced" once shown (needs a DOM test setup such as jsdom, a new dev dependency; Lauren's call).

- UI copy and ADR-0008 still say "shop" (InstallHelp "works in the shop", ADR-0008 "walk a shop"); American usage is "store". ADR-0008 is accepted, so only the UI copy can change.

## Done
