# Daily 20 Streak Tracker

Gamified 365-day streak tracker for the Daily 20 program. Runs on Replit, syncs across iPhone and Mac because the data lives on the server, not the device.

## What It Does

- Shows today's workout (phase, day type, the 20, both extensions) computed from the calendar. Your phone is now the coach.
- One-tap logging: Did the 20 / Emergency 20 / Sport swap / Sick day, plus +5/+25 extension toggles
- XP for every workout, streak bonuses every 7 days
- 13 levels, Walk-On to Hall of Fame (you know the arc)
- 16 badges to earn
- GitHub-style heatmap of the whole season. Tap any past square to log or fix a day you forgot.
- Confetti. Obviously.

## Deploy on Replit (10 minutes)

1. Go to replit.com, click **Create App**, choose **Node.js** template. Name it `daily-20`.
2. Delete the default `index.js` if present. Upload these files keeping the structure:
   - `package.json`
   - `server.js`
   - `public/index.html`
3. In the Shell tab: `npm install`
4. Optional but recommended: in **Secrets** (lock icon), add key `PIN` with a numeric value. This locks logging to you.
5. Hit **Run**. Open the webview URL. That's your tracker.

### Keeping it always-on

- The dev URL sleeps when idle. It wakes on visit, which is fine for a tracker.
- For a permanent URL: **Deploy** > choose **Reserved VM** (data file persists) or any deployment type if Replit DB is available (the app auto-detects `REPLIT_DB_URL` and uses it, which survives redeploys).

## Put It on Your iPhone

1. Open the app URL in Safari
2. Share button > **Add to Home Screen**
3. It now looks and launches like an app. Log the day from the couch at 11:58 PM.

Do the same in Chrome/Safari on the Mac, or just bookmark it.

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

## Notes

- The program calendar (phases, day types, workouts) is baked into `public/index.html`. Season runs Jul 19, 2026 to Jul 18, 2027.
- Data is a single JSON blob: automatic Replit DB when available, otherwise `data/streak.json`.
- Day boundary is your device's local midnight. Done before midnight counts.
