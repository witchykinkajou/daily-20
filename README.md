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

A KV namespace belongs to the account that created it, so the id in `wrangler.jsonc` is a
placeholder and always will be — every deployment needs its own. If you'd rather not carry a
modified `wrangler.jsonc` in your working tree forever, copy it to `wrangler.local.jsonc` (which
is gitignored), put your id there, and deploy with `npm run deploy:mine`.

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
(SHA-256 with a per-profile random salt) and never stored in plaintext. Guessing is rate
limited: five wrong PINs per minute against one profile, twenty per minute from one address,
after which the endpoint returns 429.

Budget is consumed only by a wrong PIN against a profile that already exists, so ordinary use
never reaches the limiter and a correct PIN is never throttled — not even while that profile is
under attack. The counters live at the edge rather than in KV, deliberately: KV allows 1,000
writes a day on the free tier, so counting failures there would let an attacker burn the app's
own write quota and take the tracker down.

This is still a modest lock, not real authentication. There is no lockout, no second factor,
and no account recovery. Use something longer than six characters and don't reuse a password
you care about.

**Why rate limiting, decided 2026-08-07.** The repo is public and contains the deploy
instructions, worker URLs follow a predictable pattern, and profile names are short and
human-chosen — so the endpoint and half the credential pair are both discoverable. Unthrottled
guessing was the one thing that made that combination genuinely weak. Full authentication
(sessions, tokens, recovery) stays out of scope: this is a habit tracker shared with friends,
and the blast radius of a compromised profile is one person's workout log.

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

## Design decisions

**Decided, not yet built.** Everything above this line describes the app as it is; this section
describes what it is becoming. Lines marked `LOCKED` govern scoring, streaks, or a user's history —
changing one changes what someone already earned, so it takes a deliberate decision, not a
drive-by edit.

**Audience: me, people I hand the URL to, and anyone who deploys their own copy.**
The code is public; the deployments are not shared. Each one is a single person's Cloudflare
account holding data for them and a few friends — so there is no signup funnel, no billing, and no
abuse handling beyond the PIN rate limiting under Profiles. The PIN stays a keep-honest-people-out
lock, and real authentication stays out of scope until this stores something a stranger would want.

**One habit at a time, stored as seasons.** `LOCKED`
Keys become `program:<profile>:<seasonId>` and `entries:<profile>:<seasonId>`, plus a pointer to
the active season. Exactly one season is active at a time. Finished seasons stay readable and
read-only.
Why: adopting more than one significant habit at once doesn't work. The constraint belongs in the
model, not in the user's willpower. The old single-slot keys made a second habit impossible without
destroying the first one's history.

**XP and levels reset each season; a lifetime layer sits above.** `LOCKED`
Every season starts at 0 XP, level 1. A permanent record tracks seasons completed, lifetime days
logged, and a shelf of finished seasons with their final level and badges.
Why: a near-perfect 365-day season yields roughly 3,450 XP, which is Hall of Fame exactly. Carrying
XP forward maxes the curve during habit #1 and leaves every later habit played at the top of the
ladder. Day 1 of a new habit really is day 1.

**Level and badge thresholds scale to the season.** `LOCKED`
Every existing level threshold is multiplied by one scale factor:

    perfectAttendanceXp(season) = dueDays × XP.full + floor(dueDays / 7) × XP.weekStreakBonus
    scale                       = perfectAttendanceXp(season) / 4170

4,170 is the perfect-attendance XP of the original 365-day daily season, so `scale` is exactly 1 for
that program and every threshold keeps the value it has today — 100, 150, 280, 450, 660, 900, 1200,
1550, 1950, 2400, 2900, 3450. A 30-day season paces identically at 1/12th the numbers.

Extensions are deliberately **excluded** from the denominator: they stay what they are today,
overshoot that gets you to a level faster rather than a bar you must clear. Badge XP is excluded
too — badges award XP, so including them would feed the level thresholds they contribute to.
Day-count badges become fractions of due days rather than fixed 100 / 183 / 300.

Why: at fixed thresholds a 30-day habit caps near 350 XP — eleven levels and five badges silently
unreachable, with nothing in the UI admitting it. Scaling against *theoretical maximum* XP instead
(8,220 for the Daily 20, assuming every extension every day) would have moved Hall of Fame from
3,450 to 8,220 and demoted the in-flight season the day it shipped.

**`baseMinutes` becomes `amount` + `unit`, `amount` optional.**
`{amount: 20, unit: "minutes"}` → "DID THE 20 MINUTES". `{amount: 1, unit: "mile"}` → "DID THE 1
MILE". Omit `amount` and the button reads "DID IT". Countable units also yield lifetime totals.
Why: minutes was never general, and a mile-a-day habit would have stored a fake number that nothing
read.

**A weekday may be off; the streak counts only due days.** `LOCKED`
`dayTypes` gains the ability to mark a weekday off. Streak = consecutive due days met. Off days are
neutral: they neither break nor extend a streak.
Why: the rule was "consecutive logged days", and the Daily 20 has all seven weekdays active — so a
scheduled off day would have silently killed streaks the first time anyone used one.

**The generator is the only content model. No date maps.**
Content stays `dayTypes[weekday] × phases[block]`. There is no per-date override table. A meal plan
is expressible only as a repeating week; meal planning is not a goal of this app.
Why: the generator guarantees a program covers its whole season by construction — no day is ever
blank and nothing expires mid-season. A date map trades that away, along with periodization, for a
use case other apps already serve well.

**Import is JSON paste or upload.**
Round-trips with `/api/export` and reuses `validateProgram`. No CSV or Markdown parser.
Why: under the generator a program is only 7–20 strings. The good authoring path is describing the
habit to an LLM and pasting back valid JSON, not a bespoke file format.

**Voice is a named theme chosen per program.**
`theme: "football" | "plain"` selects a curated set of 13 level names, 16 badge names, and 4 status
labels. Curated sets only — labels are not individually editable. Under `plain`, `emergency` reads
as "minimum version" and `sport` as "something else that counts".
Why: "Sport swap" and "Franchise QB" are noise for someone tracking twenty minutes of reading, and
29 free-text label fields is an editor nobody fills in.

**A season completes by calendar; it can be retired early.** `LOCKED`
Reaching `seasonDays` completes a season. A "Retire this habit" action archives it early with its
real day count. Both land on the shelf, labeled honestly — "retired day 40 of 365" beside
"completed". Only calendar completion increments the lifetime "seasons completed" count; a retired
season appears on the shelf but does not count.
Why: seasons end by date, but habits become ingrained by judgment. With no early exit, quitting
means deleting your data or staring at a dead habit for months. And if retiring counted as
completing, the lifetime number would stop meaning anything.

**The app keeps the name Daily 20.** The `DAILY20` binding and the `daily-20` worker name stay.
"Daily 20" is both the app and the first program that runs on it.

**Not decided.** `docs/local-first-sketch.md` proposes moving the source of truth from KV onto the
device, with sync as an optional layer on top. It is a sketch, nothing more — everything in this
section above it still assumes the server holds the data.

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

## License

MIT — see [LICENSE](LICENSE). Fork it, deploy it, change the program, rename the levels.

The programs in `public/programs/` are part of the same license. They are one person's training
plan, not medical advice; if a workout in there is a bad idea for your body, it is a bad idea for
your body.
