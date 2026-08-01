# Daily 20 Streak Tracker

Gamified daily-habit streak tracker. Runs on Cloudflare Workers, syncs across iPhone and Mac
because the data lives at the edge, not on the device. Free tier only — this app is nowhere
near any paid threshold.

The Daily 20 is the default program, not the only one. Each profile carries its own program
document, so a Daily 10 and a Daily 45 can share one deployment with completely different
exercises.

## What It Does

- Shows today's workout (phase, day type, the session, its extensions) computed from the calendar. Your phone is now the coach.
- One-tap logging: Did it / Emergency / Sport swap / Sick day, plus a toggle per extension tier
- XP for every workout, streak bonuses every 7 days
- 13 levels, Walk-On to Hall of Fame (you know the arc)
- 16 badges to earn
- GitHub-style heatmap of the whole season. Tap any past square to log or fix a day you forgot.
- Confetti. Obviously.
- Multi-profile: you and anyone you share the URL with each get a private, separate season.
- Per-profile programs: duration, schedule, phases, and every workout are editable in the app.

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

## Programs

A program is a document, not code. `public/programs/daily-20.json` holds the original season;
`blank.json` is an empty scaffold. Pick one at signup, then edit it in the app under
**Edit my program** — changes save to your profile only.

The document describes its own shape, so it stretches from a fully periodized season down to
one repeated workout:

```jsonc
{
  "name": "Daily 10",
  "baseMinutes": 10,           // drives the title and every button label
  "startDate": "2026-08-01",   // day 1
  "seasonDays": 365,
  "extensions": [              // optional add-ons, 0-6 of them
    { "id": "ext1", "label": "+5", "xp": 3 }
  ],
  "dayTypes": {                // weekday -> name; repeat a name for a single routine
    "0": "Rest", "1": "Move", "2": "Strength", "3": "Move",
    "4": "Strength", "5": "Move", "6": "Rest"
  },
  "cycle": {                   // blocks repeat for the whole season
    "blocks": [{ "phase": "Base", "weeks": 1 }],
    "cruiseWeeks": []
  },
  "phases": {
    "Base": {
      "tempo": "Ten honest minutes.",
      "workouts": {
        "Move": { "main": "10 min brisk walk.", "ext1": "Add 5 min." },
        "Strength": { "main": "Squats, pushups, plank." },
        "Rest": { "main": "Walk." }
      }
    }
  }
}
```

`"*"` as a workout key means "every day type", which is what the **Use one for all days**
toggle writes. A single phase block means no periodization and hides the phase tag.

Adding a program template: drop a JSON file in `public/programs/`, add an `<option>` to the
picker in `index.html`, redeploy. The server validates any program before storing it.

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
| Each extension | set per tier in the program (+3 / +7 on the Daily 20) |
| Sport swap | 8 |
| Emergency session | 4 |
| Sick day | 0 (streak preserved) |
| Every 7-day streak milestone | +10 |
| Each badge | +25 |

Hall of Fame (3,450 XP) requires a near-perfect season with regular extensions. It is supposed to be hard.

## Architecture

- `public/index.html` — the entire UI, scoring, and program editor. No build step.
- `public/programs/*.json` — starting program templates, served as static assets.
- `src/worker.js` — the API over Workers KV, including program validation. Static files are
  served by the `assets` binding before the Worker ever runs.
- Storage keys: `entries:<profile>` for the log, `auth:<profile>` for the salted PIN hash,
  `program:<profile>` for the training plan.

## Notes

- Profiles created before programs existed have none stored and fall back to `daily-20.json`
  at load time. Opening the editor and hitting Save pins a private copy to that profile.
- Day boundary is your device's local midnight. Done before midnight counts.
- KV is eventually consistent, so a log written on your phone can take up to a minute to appear
  on a Mac that's already open. The device doing the writing always shows the change instantly.
  Reload if you're impatient.
- If you and your friend somehow log to the same profile at the same instant, last write wins.
  Not worth engineering around for a workout tracker.

## Free tier headroom

Workers gives 100,000 requests/day and KV gives 1,000 writes/day. Logging a workout is one
write. You will use roughly 2.
