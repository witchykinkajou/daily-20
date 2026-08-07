# Local-first data layer — sketch

**Status: proposed, not built.** Nothing here is decided. This describes what the data layer
would become if the device, rather than KV, held the truth.

The one-line version: **the app boots and works with no account and no network. Sync is a
capability you turn on, not a thing the app is built out of.**

---

## What is true today

`public/index.html` already computes everything. Scoring, streaks, levels, badges, the heatmap —
all of it runs in `computeGame()` from two objects held in memory:

```js
let entries = {};   // "2026-08-07" -> { status, exts, loggedAt }
let program = {};   // the program document
```

The server is not a brain. `src/worker.js` is 277 lines of KV CRUD plus `validateProgram`. Every
mutation is a round trip that returns *the entire entries map* and replaces local state wholesale
(`logToday`, `clearDay`, `logPast`, `clearPast` all do `entries = res.entries; render()`).

So the client is already local-first in every respect except one: it refuses to start without the
network. `loadState()` is the only thing standing between you and an offline app, and its failure
path is a dead end — "Can't reach the tracker."

That is the whole inversion. You are not rewriting the app. You are demoting the server.

---

## Storage engine: localStorage, behind an adapter

A season is roughly 365 entries at ~80 bytes plus a program document — call it 50 KB. A shelf of
finished seasons stays under 500 KB. localStorage's 5 MB budget holds a hundred seasons.

Use it, for one specific reason: **it is synchronous.** `render()` and `computeGame()` currently
read `entries` as a plain object with no `await` anywhere in the call graph. IndexedDB would put a
promise in front of every read and force async through the entire render path, for a size problem
that does not exist.

But put it behind `public/js/store.js` so that every `localStorage` call in the codebase lives in
one file. If the shelf ever grows past comfort, that file changes and nothing else does.

**The one real risk, and it is worth stating loudly.** Safari's tracking prevention evicts
script-writable storage — localStorage *and* IndexedDB alike — after 7 days without interaction
with the site. Web apps added to the Home Screen get their own storage and are exempt. Your README
already tells people to Add to Home Screen; under local-first that instruction stops being a nicety
and becomes the thing standing between a user and a deleted 300-day streak.

Two consequences:

1. The app should detect `window.navigator.standalone === false` on iOS Safari and say so, plainly,
   near the streak count. Not a dismissible toast — a persistent line.
2. This is the honest argument for a paid tier, and it is not "sync." It is **backup**. Local-only
   storage on a browser you did not install is genuinely lossy, and no amount of good engineering on
   your side fixes it. That is a real problem worth $5/mo to someone 200 days into a habit.

---

## Key layout

Shard by season, because seasons are already the LOCKED unit of your model.

```
d20:meta                       { schema: 3, activeSeasonId, deviceId, sync: {...} }
d20:season:<id>                { id, name, startDate, seasonDays, state, retiredOnDay, updatedAt }
d20:season:<id>:program        { ...program document, updatedAt }
d20:season:<id>:entries        { "2026-08-07": { status, exts, loggedAt, updatedAt }, ... }
```

`<id>` is a `crypto.randomUUID()` minted at season creation, never a slug — two devices creating a
season offline must not collide.

**The lifetime record is not stored.** `seasonsCompleted`, `lifetimeDaysLogged`, and the shelf are
all derivable by folding over `d20:season:*`. Deriving them deletes an entire category of sync bug:
counters are the one thing LWW genuinely cannot merge, and the fix is to not have any.

---

## Two new fields, and why each exists

```js
entries["2026-08-07"] = {
  status: "full",
  exts: { ext5: true },
  loggedAt: "2026-08-07T23:58:12.400Z",   // when the human logged it — user-visible
  updatedAt: "2026-08-07T23:58:12.400Z",  // when this record last changed — merge only
}
```

`loggedAt` cannot double as the merge clock. It is *scored* — "Midnight Special" and "Dawn Patrol"
read the wall-clock time out of it. Editing a past day months later must not move it, but must move
the merge clock. They are different facts and need different fields.

**Deletes need tombstones.** `clearDay` currently does `delete entries[date]`. Under sync, a delete
that removes the key is indistinguishable from a key that device B has not seen yet, so B's stale
copy resurrects it on the next merge. Instead:

```js
entries["2026-08-07"] = { deleted: true, updatedAt: "..." }
```

`computeGame()` treats a tombstone as a miss, identically to an absent key. Tombstones older than
90 days get swept at boot.

---

## Sync: state-based, LWW per date. No op log.

This is the design decision that matters, so here is the argument.

An outbox or operation log is what you need when operations do not commute — increments, list
inserts, text edits. Every operation in this app is *"set this date to this value."* That is
idempotent and commutative under last-write-wins. Which means the merge is a pure function over two
maps:

```js
// public/js/merge.js
export function mergeEntries(local, remote) {
  const out = { ...local };
  for (const [date, r] of Object.entries(remote)) {
    const l = out[date];
    if (!l || r.updatedAt > l.updatedAt) out[date] = r;
  }
  return out;
}
```

Nine lines, no ordering requirement, no delivery guarantee, self-healing. A sync that fails halfway
leaves no corrupt intermediate state — the next sync converges anyway. This follows the pattern you
already established when you pulled `calendar.js` out to be testable in Node (918a6c2); `merge.js`
gets the same treatment and a table-driven `test/merge.test.js`.

**Programs** merge the same way, but whole-document: `remote.updatedAt > local.updatedAt` replaces
it. Two devices editing a program offline means one edit is lost. That is an acceptable loss for a
document edited a handful of times at season start, and it is the same trade you already document
for concurrent logging ("last write wins. Not worth engineering around").

**Do not reach for a CRDT.** Yjs and Automerge solve concurrent editing of shared mutable structure.
You have one person with two devices touching disjoint dates. LWW-per-date is not a compromise here,
it is the correct answer, and it costs nine lines instead of 100 KB and a lifetime of debugging.

**Clock skew** is LWW's known weakness. Mitigate it cheaply: the server clamps any `updatedAt` more
than a few minutes in its own future down to server time on receipt. Do not build hybrid logical
clocks for a workout tracker.

---

## Wire protocol: one endpoint

```
POST /api/sync
  { since, deviceId, seasons: { <id>: { season, program?, entries: { ...changed only } } } }
→ { cursor, seasons: { <id>: { season, program?, entries: { ...newer than `since` } } } }
```

Push and pull in one round trip. The device sends records with `updatedAt` above its last
acknowledged watermark; the server returns records above `since`. Both sides run the same
`mergeEntries`. The server stores the merged result.

This one endpoint subsumes `/api/state`, `/api/log`, `/api/log/:date`, and `/api/program`.

Sync triggers: on boot, on visibility change, and debounced ~2s after any local write. Never
blocking, never in the render path. If it fails, nothing happens — you are already showing correct
local state.

---

## Boot sequence

Today (`index.html:812`):

```js
if (getProfile() && getPin()) loadState();   // network, or a dead end
else showSignIn();                           // wall
```

Proposed:

```js
const store = Store.open();                       // sync, local, never fails
if (!store.activeSeasonId) return showFirstRun();  // pick a template, name it, go
render(store);                                     // instant, offline, no account
if (store.sync.enabled) Sync.run().then(() => render(store));
```

The sign-in modal stops being a gate and becomes an optional "Turn on sync" screen in settings.
This is the largest user-visible change in the whole proposal and it is strictly an improvement: the
app opens instantly, works on a plane, and asks nothing of a first-time visitor.

---

## A service worker is required, not optional

Local-first data does not survive an offline launch on its own — a Home Screen app with no service
worker still fetches `index.html` from the network and fails. One cache-first service worker over
`index.html`, `js/*`, and `programs/*` is what actually delivers the offline promise. Small, but it
is a dependency of the goal, not a follow-up.

---

## Migration for the profiles that exist

You and your friends have live data in `entries:<profile>`. Nobody loses a day:

1. New client boots, finds no local store but finds `d20profile` / `d20pin` in localStorage.
2. Calls the **existing** `/api/state` once.
3. Writes the result into a fresh season, `updatedAt` seeded from each entry's `loggedAt`.
4. Sets `activeSeasonId`, stamps `migratedFrom: 2`, enables sync with the same profile/PIN.

The old endpoints stay for one release, then come out. The Worker keeps `validateProgram` exactly as
it is — server-side validation still matters, because the sync endpoint now accepts program
documents from a client you do not control.

---

## Files

| File | Change |
|---|---|
| `public/js/store.js` | **new** — schema, migrations, the only file touching localStorage |
| `public/js/merge.js` | **new** — pure merge functions, no DOM, no network |
| `public/js/sync.js` | **new** — the only file that calls `fetch` |
| `public/sw.js` | **new** — cache-first app shell |
| `public/index.html` | ~12 `api(...)` call sites become store writes + a sync nudge; boot rewritten |
| `src/worker.js` | add `/api/sync`; keep old endpoints one release; `validateProgram` unchanged |
| `test/merge.test.js` | **new** — merge table, tombstones, clock skew, idempotence |
| `wrangler.jsonc` | unchanged |

Suggested order, each step shippable on its own:

1. `store.js` + migration, still syncing through the old endpoints. Nothing user-visible changes,
   but the truth has moved to the device.
2. Boot from local, render before network. This is where the app starts feeling different.
3. `merge.js` + `/api/sync`, old endpoints deprecated.
4. Service worker.
5. Seasons on top of the new store — which is the LOCKED work you already designed, and it is much
   easier once season is the storage unit rather than a global key prefix.

---

## What this buys you, before any monetization question

- Works offline, which matters for an app whose core action happens at 11:58 PM on a couch
- Deletes the eventual-consistency caveat from your README — the device is authoritative now
- Deletes the 1,000-KV-writes/day ceiling from the free-tier section
- Makes the repo demoable with zero deploy, which is what actually gets an open-source habit
  tracker used
- Makes the paid tier a clean addition rather than a fork: the OSS repo ships the client *and* a
  self-hostable sync Worker; the paid product is a hosted instance of that same Worker with
  accounts, backups, and reminders

## Accepted losses

- Two devices editing the same program offline: one edit is lost, silently
- Two devices editing the same *date* offline: later `updatedAt` wins, silently
- Device clock set badly wrong: that device's writes may lose to older ones
- Browser storage evicted before a sync: that data is gone, and only backup fixes it
