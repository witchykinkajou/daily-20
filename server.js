// Daily 20 Streak Tracker - server
// Storage: Replit DB when available (survives deployments), local JSON file otherwise.

const express = require("express");
const fs = require("fs");
const path = require("path");

const app = express();
app.use(express.json());
app.use(express.static(path.join(__dirname, "public")));

const PORT = process.env.PORT || 3000;
const PIN = process.env.PIN || ""; // set a PIN in Replit Secrets to lock writes
const DB_URL = process.env.REPLIT_DB_URL || "";
const DATA_DIR = path.join(__dirname, "data");
const DATA_FILE = path.join(DATA_DIR, "streak.json");
const KEY = "daily20_entries_v1";

// ---------- storage ----------
async function loadEntries() {
  if (DB_URL) {
    try {
      const r = await fetch(`${DB_URL}/${KEY}`);
      if (r.status === 404) return {};
      const text = await r.text();
      if (!text) return {};
      try { return JSON.parse(text); } catch (_) {}
      try { return JSON.parse(decodeURIComponent(text)); } catch (_) {}
      return {};
    } catch (e) {
      console.error("Replit DB read failed, falling back to file:", e.message);
    }
  }
  try {
    return JSON.parse(fs.readFileSync(DATA_FILE, "utf8"));
  } catch (_) {
    return {};
  }
}

async function saveEntries(entries) {
  const json = JSON.stringify(entries);
  if (DB_URL) {
    try {
      await fetch(DB_URL, {
        method: "POST",
        headers: { "Content-Type": "application/x-www-form-urlencoded" },
        body: `${KEY}=${encodeURIComponent(json)}`,
      });
      return;
    } catch (e) {
      console.error("Replit DB write failed, falling back to file:", e.message);
    }
  }
  if (!fs.existsSync(DATA_DIR)) fs.mkdirSync(DATA_DIR, { recursive: true });
  fs.writeFileSync(DATA_FILE, json);
}

// ---------- auth ----------
function checkPin(req, res, next) {
  if (!PIN) return next(); // no PIN configured, open mode
  if ((req.headers["x-pin"] || "") === PIN) return next();
  res.status(401).json({ error: "bad pin" });
}

// ---------- api ----------
app.get("/api/state", async (_req, res) => {
  const entries = await loadEntries();
  res.json({ entries, pinRequired: !!PIN });
});

app.post("/api/log", checkPin, async (req, res) => {
  const { date, status, ext5, ext25, loggedAt } = req.body || {};
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date || "")) return res.status(400).json({ error: "bad date" });
  const valid = ["full", "emergency", "sport", "sick"];
  if (!valid.includes(status)) return res.status(400).json({ error: "bad status" });
  const entries = await loadEntries();
  entries[date] = {
    status,
    ext5: !!ext5,
    ext25: !!ext25,
    loggedAt: loggedAt || new Date().toISOString(),
  };
  await saveEntries(entries);
  res.json({ ok: true, entries });
});

app.delete("/api/log/:date", checkPin, async (req, res) => {
  const entries = await loadEntries();
  delete entries[req.params.date];
  await saveEntries(entries);
  res.json({ ok: true, entries });
});

app.get("/api/verify-pin", (req, res) => {
  if (!PIN) return res.json({ ok: true });
  res.json({ ok: (req.headers["x-pin"] || "") === PIN });
});

app.listen(PORT, "0.0.0.0", () => {
  console.log(`Daily 20 tracker running on :${PORT}`);
  console.log(DB_URL ? "Storage: Replit DB" : "Storage: local file (data/streak.json)");
  console.log(PIN ? "PIN protection: ON" : "PIN protection: OFF (set PIN secret to enable)");
});
