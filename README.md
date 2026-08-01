# Daily 20 Streak Tracker

Gamified 365-day streak tracker for the Daily 20 program. Runs on Cloudflare Workers, syncs
across iPhone and Mac because the data lives at the edge, not on the device. Free tier only —
this app is nowhere near any paid threshold.

## What It Does

- Shows today's workout (phase, day type, the 20, both extensions) computed from the calendar. Your phone is now the coach.
- One-tap logging: Did the 20 / Emergency 20 / Sport swap / Sick day, plus +5/+25 extension toggles
- XP for every workout, streak bonuses every 7 days
- 13 levels, Walk-On to Hall of Fame (you know the arc)
- 16 badges to earn
- GitHub-style heatmap of the whole season. Tap any past square to log or fix a day you forgot.
- Confetti. Obviously.
- Multi-profile: you and anyone you share the URL with each get a private, separate season.

## Deploy (10 minutes, $0)

You need a free Cloudflare account. No credit card.

```bash
npm install
npx wrangler login          # opens a browser to authorize
npm run kv:create           # creates the KV namespace
```

`kv:create` prints something like:

```
[[kv_namespaces]]
binding = "DAILY20"
id = "a1b2c3d4e5f6..."
```

Paste that `id` into `wrangler.jsonc`, replacing `PASTE_KV_NAMESPACE_ID_HERE`. Then:

```bash
npm run deploy
```

You get a permanent URL like `https://daily-20.<your-subdomain>.workers.dev`. It never sleeps
and there is no cold start to speak of.

### Local development

```bash
npm run dev     # http://127.0.0.1:8787 with a local KV simulation
npm run tail    # stream live logs from the deployed Worker
```

## Put It on Your iPhone

1. Open the app URL in Safari
2. Share button > **Add to Home Screen**
3. It now looks and launches like an app. Log the day from the couch at 11:58 PM.

Do the same in Chrome/Safari on the Mac, or just bookmark it.

## Profiles

First visit asks for a name and a PIN. A name nobody has claimed yet becomes yours, locked to
that PIN. Entering the same name and PIN on any other device opens the same season — that is
how phone/Mac sync works.

To give it to a friend: send them the URL. They pick their own name, and their data is stored
under a separate key. They never see yours and you never see theirs.

**Note on the PIN.** It gates one person's workout log from another's. It is hashed
(SHA-256 with a per-profile random salt) and never stored in plaintext, but there is no
rate limiting on guesses, so treat this as a "keep honest people out" lock rather than real
security. Use something longer than 6 characters and don't reuse a password you care about.

## Your Data

The **Download my data** button in the app writes a JSON file of your entire season. There is
also an API endpoint if you'd rather script it:

```bash
curl https://your-app.workers.dev/api/export \
  -H "X-Profile: yourname" -H "X-Pin: yourpin" -o daily20.json
```

## XP Cheat Sheet

| Action | XP |
|--------|-----|
| Full workout | 10 |
| +5 extension | +3 |
| +25 extension | +7 |
| Sport swap | 8 |
| Emergency 20 | 4 |
| Sick day | 0 (streak preserved) |
| Every 7-day streak milestone | +10 |
| Each badge | +25 |

Hall of Fame (3,450 XP) requires a near-perfect season with regular extensions. It is supposed to be hard.

## Architecture

- `public/index.html` — the entire UI, program calendar, and scoring. No build step.
- `src/worker.js` — three API endpoints over Workers KV. Static files are served by the
  `assets` binding before the Worker ever runs.
- Storage keys: `entries:<profile>` for the log, `auth:<profile>` for the salted PIN hash.

## Notes

- The program calendar (phases, day types, workouts) is baked into `public/index.html`. Season runs Jul 19, 2026 to Jul 18, 2027.
- Day boundary is your device's local midnight. Done before midnight counts.
- KV is eventually consistent, so a log written on your phone can take up to a minute to appear
  on a Mac that's already open. The device doing the writing always shows the change instantly.
  Reload if you're impatient.
- If you and your friend somehow log to the same profile at the same instant, last write wins.
  Not worth engineering around for a workout tracker.

## Free tier headroom

Workers gives 100,000 requests/day and KV gives 1,000 writes/day. Logging a workout is one
write. You will use roughly 2.
