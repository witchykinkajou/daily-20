# Daily 20 Streak Tracker

Gamified daily-habit streak tracker. Runs on Cloudflare Workers, syncs across iPhone and Mac
because the data lives at the edge, not on the device. Free tier only — this app is nowhere
near any paid threshold.

The Daily 20 is the default program, not the only one. Each profile carries its own program
document, so a Daily 10 and a Daily 45 can share one deployment with completely different
exercises.

## What It Does

- Shows today's session as a clock-marked list, computed from the calendar. Your phone is now the coach.
- Tap any underlined time in the workout to run it: holds, sides, sets and work/rest intervals. A stopwatch covers the rest.
- Hold the bulb to log it. Emergency / Sport swap / Sick day live behind **swap**, plus a toggle per extension tier.
- Three screens, one swipe apart: Today, The Season, The Record.
- The Season is a 365-tick ring, a bar per month, and a tappable grid. Tap any past day to log or fix one you forgot.
- 16 badges. No XP, no rank ladder — the streak is the score.
- Log it and the light blows out the whole screen for a beat, radiating from the button. Pitch-black room to floodlit room, then your eyes adjust.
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
    { "id": "ext1", "label": "+5" }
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

### Steps

A workout can carry `steps` instead of `main`. Each step is a `[marker, text]` pair, where the
marker is the clock position inside the session, `"A"`/`"B"`/`"C"` on a pick-one day, or `null`
for an unclocked flow position. The app renders them as a scannable list rather than a
paragraph. A `main` string is still accepted and gets split on `→` for display.

```jsonc
"Sprint": {
  "steps": [
    ["0:00",  "Reset + prime: 90/90 switches, leg swings, pogo hops x20"],
    ["4:00",  "10-yd sprint x4 · 20-yd sprint x3 at 85-90%, full recovery"],
    ["18:00", "Down-shift: crocodile breathing x8, couch stretch"]
  ],
  "tip": "Speed dies in fatigue, so rest IS the programming.",
  "office": false,             // shoes-only day, no equipment needed
  "pick": false,               // true = the steps are alternatives, not a sequence
  "ext1": "2 more 20-yd sprints."
}
```

### Timers

The app reads timers out of the step text, so there is nothing extra to fill in:

| Written as | Runs as |
|------------|---------|
| `deep squat hold 60 sec` | 5 seconds to get set, then a countdown |
| `pigeon 90 sec/side` | Side 1, a 5 second switch, side 2 |
| `Dead Hang 3 x 30 sec` | Three sets, waiting for a tap between them |
| `10 rounds of 40 sec work / 20 sec rest`, `30/30 x10` | Automatic work/rest rounds |
| `max hold, cap 2:00` | Counts up, stops at the cap |
| A `"4:00"` step marker | A countdown to the next marker |

Anything 5 minutes or longer keeps running behind the shorter ones, so you can time a plank
inside a 14-minute circuit. Seconds under 10 (`3-sec holds`) are read as tempo and left alone.
Beeps use web audio, which an iPhone mutes when its ringer is on silent. The screen stays awake
while a timer runs, where the browser allows it.

### Calendar months

`cycle` repeats blocks of whole weeks, which cannot express "the 1st is a test day and the last
week is a deload" when months are 28-31 days long. For that, switch modes:

```jsonc
"schedule": { "mode": "calendar-months" },
"months": ["Fast", "Engine", "Armor"],   // one phase per month from startDate
"skeleton": {                            // the four phases inside every month
  "cruiseDays": 6,                       // deload tail, ending the day before the last
  "baselineName": "Baseline Test 20",    // the 1st
  "retestName": "Retest 20"              // the last day
},
"overrides": {                           // per-date replacements, keyed by block index
  "11": {
    "stageLabels": { "cruise": "Retest Week", "retest": "The Finale" },
    "days": { "25": { "name": "Engine Retest", "steps": [[null, "15-min distance test."]] } }
  }
}
```

With `skeleton` set, each phase may carry a `test` step list (the battery its test days run),
plus `label`, `letter`, `job` and `rules` for the season screen. A phase may also declare its
own `dayTypes`, so each month can name its weekdays differently. Omit `skeleton` and every day
is an ordinary training day.

Adding a program template: drop a JSON file in `public/programs/`, add an `<option>` to the
picker in `index.html`, redeploy. The server validates any program before storing it.

## Your Data

The **Download my data** button in the app writes a JSON file of your entire season. There is
also an API endpoint if you'd rather script it:

```bash
curl https://your-app.workers.dev/api/export \
  -H "X-Profile: yourname" -H "X-Pin: yourpin" -o daily20.json
```

## Badges

There is no XP and no rank ladder. The streak is the score; badges just mark the moments worth
marking, and they are named after the program rather than a locker room.

| Badge | Earned by |
|-------|-----------|
| Day One | Logging day 1 |
| First Week / Three Weeks / Full Month | 7-, 21- and 30-day streaks |
| Hundred / Halfway / Three Hundred / The Season | 100, half, 300 and every day logged |
| Back On | Logging the day after a miss |
| 11:58 / Before Six | Logged between 11pm and midnight, or before 6:30am |
| Extended | 25 extensions |
| Perfect Month | A whole month with zero misses |
| Test Sweep | Both test days in six months (needs `skeleton`) |
| Court Time | 10 sport swaps |
| Break Glass | The first Emergency session |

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
