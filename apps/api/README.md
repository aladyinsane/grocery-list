# apps/api

The Cloudflare Worker: the sync API, the D1 schema, and the built PWA served from the same
origin (ADR-0003). One `wrangler deploy` publishes both.

```
wrangler.toml            Worker config, D1 binding, static assets binding
migrations/0001_init.sql households + items
src/index.ts             routing and per-request auth
src/auth.ts              token minting and hashing (ADR-0004)
src/db.ts                the sync merge rules in SQL (ADR-0005)
src/http.ts              response helpers and security headers (page loads skip the Worker
                         and get theirs from apps/web/public/_headers)
src/routes/              the three endpoints
```

## The interesting part

`db.ts` puts every write into a single `db.batch()`. D1 runs a batch as one transaction, in
order, so the first statement bumps the household's revision and every later statement
reads that value back with a subquery. A whole mutation batch therefore lands atomically
under one revision number, with no window in which the counter has moved but the items it
describes have not.

`GET /api/list` reads the household's counters and the items in one batch too. Otherwise a
write landing between the two reads could purge a delete the phone hadn't seen, and the
phone would keep that item without being told to resync.

**A deleted item can come back in one rare case, and we accept it (2026-12-24).** A phone's
add is saved but the reply is lost, the other phone deletes the item, and the first phone
stays offline for more than 30 days. By the time it sends the add again, the record of the
delete is gone, so the item is added again. Nothing is lost and both phones agree. Someone
just deletes it again.

The individual statements are written so that replaying them changes nothing: inserts
collide on the client-generated id, and field updates only fire when the incoming
timestamp beats the stored one. That is what makes the endpoint safe to retry blindly.

**"Clear checked" names its items (changed 2026-12-24).** The app sends the ids that were
checked on screen, and the server deletes those that are still checked. Before this it
deleted whatever was checked when the request arrived. If the reply got lost, the app sent
the clear again, and that also deleted anything checked in between. An item the other phone
checked that hasn't reached this screen yet now stays, so nobody clears something they
didn't see. One case is left: an item on that list that gets unchecked and checked again
before the clear arrives is still deleted. A clear with no ids, from an app version before this, still works the old way.

## Tests

`test/` runs the real migration and the real queries against real SQLite, via Node's
built-in `node:sqlite` and a small D1 shim (`test/d1.ts`). D1 *is* SQLite, so this
exercises the behavior that actually matters — the conditional updates, the `ON CONFLICT`
clauses, the revision subqueries — without a Workers runtime or a network.

```
npm test -w @grocery/api
```
