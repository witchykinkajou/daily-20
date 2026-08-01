// Daily 20 Streak Tracker - Cloudflare Worker
// Static files in public/ are served by the ASSETS binding before this runs.
// This handles /api/* only. Storage is Workers KV, one blob per profile.

const entriesKey = (profile) => `entries:${profile}`;
const authKey = (profile) => `auth:${profile}`;

const PROFILE_RE = /^[a-z0-9_-]{2,24}$/;
const STATUSES = ["full", "emergency", "sport", "sick"];
const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

function json(data, status = 200, extraHeaders = {}) {
  return new Response(JSON.stringify(data), {
    status,
    headers: {
      "Content-Type": "application/json",
      "Cache-Control": "no-store",
      ...extraHeaders,
    },
  });
}

async function hashPin(pin, salt) {
  const bytes = new TextEncoder().encode(`${salt}:${pin}`);
  const digest = await crypto.subtle.digest("SHA-256", bytes);
  return [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, "0")).join("");
}

// Comparison time must not depend on how many leading characters match,
// otherwise it leaks the hash a byte at a time.
function safeEqual(a, b) {
  if (typeof a !== "string" || typeof b !== "string" || a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return diff === 0;
}

// Resolves the caller to a profile, claiming the name if nobody holds it yet.
// Returns { profile, claimed } on success or { error } on failure.
async function authenticate(request, env, { allowClaim = false } = {}) {
  const profile = (request.headers.get("X-Profile") || "").trim().toLowerCase();
  const pin = request.headers.get("X-Pin") || "";

  if (!PROFILE_RE.test(profile)) return { error: "Name must be 2-24 characters: letters, numbers, - or _." };
  if (pin.length < 6) return { error: "PIN must be at least 6 characters." };

  const stored = await env.DAILY20.get(authKey(profile), "json");

  if (!stored) {
    if (!allowClaim) return { error: "unknown profile" };
    const salt = crypto.randomUUID();
    await env.DAILY20.put(authKey(profile), JSON.stringify({ salt, hash: await hashPin(pin, salt) }));
    return { profile, claimed: true };
  }

  const candidate = await hashPin(pin, stored.salt);
  if (!safeEqual(candidate, stored.hash)) return { error: "That name is already taken by a different PIN." };
  return { profile, claimed: false };
}

const loadEntries = (env, profile) => env.DAILY20.get(entriesKey(profile), "json").then((e) => e || {});
const saveEntries = (env, profile, entries) =>
  env.DAILY20.put(entriesKey(profile), JSON.stringify(entries));

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    const { pathname } = url;

    if (!pathname.startsWith("/api/")) {
      return env.ASSETS ? env.ASSETS.fetch(request) : new Response("Not found", { status: 404 });
    }

    // Claim-or-verify a profile. The only endpoint that may create one.
    if (pathname === "/api/auth" && request.method === "POST") {
      const auth = await authenticate(request, env, { allowClaim: true });
      if (auth.error) return json({ ok: false, error: auth.error }, 401);
      return json({ ok: true, claimed: auth.claimed, profile: auth.profile });
    }

    const auth = await authenticate(request, env);
    if (auth.error) return json({ error: auth.error }, 401);
    const { profile } = auth;

    if (pathname === "/api/state" && request.method === "GET") {
      return json({ profile, entries: await loadEntries(env, profile) });
    }

    // Same payload as /api/state, but as a file the browser will download.
    if (pathname === "/api/export" && request.method === "GET") {
      const entries = await loadEntries(env, profile);
      return json(
        { profile, exportedAt: new Date().toISOString(), entries },
        200,
        { "Content-Disposition": `attachment; filename="daily20-${profile}.json"` },
      );
    }

    if (pathname === "/api/log" && request.method === "POST") {
      const body = await request.json().catch(() => ({}));
      const { date, status, ext5, ext25, loggedAt } = body;
      if (!DATE_RE.test(date || "")) return json({ error: "bad date" }, 400);
      if (!STATUSES.includes(status)) return json({ error: "bad status" }, 400);

      const entries = await loadEntries(env, profile);
      entries[date] = {
        status,
        ext5: !!ext5,
        ext25: !!ext25,
        loggedAt: loggedAt || new Date().toISOString(),
      };
      await saveEntries(env, profile, entries);
      return json({ ok: true, entries });
    }

    if (pathname.startsWith("/api/log/") && request.method === "DELETE") {
      const date = pathname.slice("/api/log/".length);
      if (!DATE_RE.test(date)) return json({ error: "bad date" }, 400);
      const entries = await loadEntries(env, profile);
      delete entries[date];
      await saveEntries(env, profile, entries);
      return json({ ok: true, entries });
    }

    return json({ error: "not found" }, 404);
  },
};
