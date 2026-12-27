// Daily 20 Streak Tracker - Cloudflare Worker
// Static files in public/ are served by the ASSETS binding before this runs.
// This handles /api/* only. Storage is Workers KV, keyed per profile:
//   auth:<profile>     salted PIN hash
//   entries:<profile>  the log
//   program:<profile>  the training program (see public/programs/*.json)

const entriesKey = (profile) => `entries:${profile}`;
const authKey = (profile) => `auth:${profile}`;
const programKey = (profile) => `program:${profile}`;

const PROFILE_RE = /^[a-z0-9_-]{2,24}$/;
const STATUSES = ["full", "emergency", "sport", "sick"];
const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
const MAX_PROGRAM_BYTES = 200_000;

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

// Budget is consumed only by a wrong PIN against a profile that exists, so
// ordinary use never touches the limiter and an attacker exhausts it in
// seconds. Two keys: one so a single address can't sweep many profiles, one so
// a distributed attack can't grind a single profile.
//
// Deliberately not KV-backed. KV allows 1,000 writes a day on the free tier, so
// counting failures there would let an attacker exhaust the app's own write
// quota — turning a brute-force defence into a denial of service.
async function noteFailedAttempt(request, env, profile) {
  const ip = request.headers.get("CF-Connecting-IP") || "unknown";
  const checks = [
    env.AUTH_FAILS_BY_PROFILE?.limit({ key: profile }),
    env.AUTH_FAILS_BY_IP?.limit({ key: ip }),
  ].filter(Boolean);
  // No bindings in local dev or tests: fail open rather than lock the app out.
  if (!checks.length) return false;
  const results = await Promise.all(checks);
  return results.some((r) => !r.success);
}

// Resolves the caller to a profile, claiming the name if nobody holds it yet.
// Returns { profile, claimed } on success or { error } on failure.
export async function authenticate(request, env, { allowClaim = false } = {}) {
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
  if (!safeEqual(candidate, stored.hash)) {
    if (await noteFailedAttempt(request, env, profile)) {
      return { error: "Too many attempts. Wait a minute and try again.", status: 429 };
    }
    return { error: "That name is already taken by a different PIN." };
  }
  return { profile, claimed: false };
}

// Steps are [marker, text] pairs: the clock position inside the session, or
// "A"/"B"/"C" on a pick-one day, or null for an unclocked flow position.
function badSteps(steps, where) {
  if (!Array.isArray(steps)) return `${where} must be an array of steps.`;
  if (!steps.length) return `${where} needs at least one step.`;
  if (steps.length > 24) return `${where} has too many steps.`;
  for (const s of steps) {
    if (!Array.isArray(s) || s.length !== 2) return `${where} steps must be [marker, text].`;
    if (s[0] !== null && (typeof s[0] !== "string" || s[0].length > 12)) {
      return `${where} has a bad step marker.`;
    }
    if (typeof s[1] !== "string" || !s[1].trim()) return `${where} has an empty step.`;
  }
  return null;
}

function badDayTypes(dt, where) {
  if (!dt || typeof dt !== "object") return `${where} must be an object.`;
  for (let d = 0; d < 7; d++) {
    if (typeof dt[String(d)] !== "string" || !dt[String(d)].trim()) {
      return `${where} needs a name for weekday ${d}.`;
    }
  }
  return null;
}

// A program describes its own shape, so the tracker can render a 7-day-type
// periodized season or a single repeated workout with the same code path.
//
// Two scheduling modes. "cycle" (the default) repeats cycle.blocks of whole
// weeks. "calendar-months" walks real calendar months from startDate, one
// phase per month, which is the only way to say "the 1st is a test day and
// the last week is a deload" when months are 28-31 days long.
//
// Rejects anything that would make the client throw while rendering.
export function validateProgram(p) {
  if (!p || typeof p !== "object" || Array.isArray(p)) return "Program must be an object.";
  if (JSON.stringify(p).length > MAX_PROGRAM_BYTES) return "Program is too large.";

  if (typeof p.name !== "string" || !p.name.trim()) return "Program needs a name.";
  if (!Number.isFinite(p.baseMinutes) || p.baseMinutes < 1 || p.baseMinutes > 600) {
    return "baseMinutes must be between 1 and 600.";
  }
  if (!Number.isInteger(p.seasonDays) || p.seasonDays < 1 || p.seasonDays > 3650) {
    return "seasonDays must be between 1 and 3650.";
  }
  if (typeof p.startDate !== "string" || !DATE_RE.test(p.startDate)) {
    return "startDate must be YYYY-MM-DD.";
  }

  if (!Array.isArray(p.extensions)) return "extensions must be an array.";
  if (p.extensions.length > 6) return "At most 6 extension tiers.";
  const extIds = new Set();
  for (const e of p.extensions) {
    if (!e || typeof e.id !== "string" || !/^[a-z0-9_]{1,16}$/.test(e.id)) return "Bad extension id.";
    if (extIds.has(e.id)) return "Duplicate extension id.";
    extIds.add(e.id);
    if (typeof e.label !== "string" || e.label.length > 12) return "Bad extension label.";
    // xp is legacy: the tracker no longer ranks. Still validated when present.
    if (e.xp !== undefined && (!Number.isFinite(e.xp) || e.xp < 0 || e.xp > 100)) {
      return "Extension xp must be 0-100.";
    }
  }

  const dtBad = badDayTypes(p.dayTypes, "dayTypes");
  if (dtBad) return dtBad;

  const mode = p.schedule && p.schedule.mode ? p.schedule.mode : "cycle";
  if (mode !== "cycle" && mode !== "calendar-months") return "Unknown schedule mode.";

  if (mode === "calendar-months") {
    if (!Array.isArray(p.months) || !p.months.length) {
      return "calendar-months needs a months array.";
    }
    if (p.months.length > 36) return "At most 36 months.";
    for (const name of p.months) {
      if (typeof name !== "string" || !p.phases || !p.phases[name]) {
        return `months references missing phase "${name}".`;
      }
    }
  } else {
    if (!p.cycle || !Array.isArray(p.cycle.blocks) || !p.cycle.blocks.length) {
      return "cycle.blocks must be a non-empty array.";
    }
    if (p.cycle.blocks.length > 24) return "At most 24 cycle blocks.";
    for (const b of p.cycle.blocks) {
      if (!b || typeof b.phase !== "string" || !b.phase.trim()) return "Each cycle block needs a phase.";
      if (!Number.isInteger(b.weeks) || b.weeks < 1 || b.weeks > 52) return "Block weeks must be 1-52.";
      if (!p.phases || !p.phases[b.phase]) return `cycle references missing phase "${b.phase}".`;
    }
    if (p.cycle.cruiseWeeks !== undefined && !Array.isArray(p.cycle.cruiseWeeks)) {
      return "cruiseWeeks must be an array.";
    }
  }

  // The four phases every block runs: test on the first day, build, a deload
  // tail, retest on the last. Absent means the block is undifferentiated.
  if (p.skeleton !== undefined) {
    const s = p.skeleton;
    if (!s || typeof s !== "object") return "skeleton must be an object.";
    if (!Number.isInteger(s.cruiseDays) || s.cruiseDays < 0 || s.cruiseDays > 21) {
      return "skeleton.cruiseDays must be 0-21.";
    }
    for (const k of ["baselineName", "retestName"]) {
      if (s[k] !== undefined && typeof s[k] !== "string") return `skeleton.${k} must be a string.`;
    }
  }

  // Per-date replacements, keyed by block index then day-of-month.
  if (p.overrides !== undefined) {
    if (!p.overrides || typeof p.overrides !== "object") return "overrides must be an object.";
    for (const [bi, ov] of Object.entries(p.overrides)) {
      if (!/^\d{1,2}$/.test(bi)) return "overrides keys must be block indexes.";
      if (!ov || typeof ov !== "object") return `overrides[${bi}] must be an object.`;
      if (ov.stageLabels !== undefined && (!ov.stageLabels || typeof ov.stageLabels !== "object")) {
        return `overrides[${bi}].stageLabels must be an object.`;
      }
      if (ov.days !== undefined) {
        if (!ov.days || typeof ov.days !== "object") return `overrides[${bi}].days must be an object.`;
        for (const [dom, day] of Object.entries(ov.days)) {
          if (!/^\d{1,2}$/.test(dom)) return `overrides[${bi}] day keys must be day-of-month.`;
          if (!day || typeof day !== "object") return `overrides[${bi}].days[${dom}] must be an object.`;
          if (typeof day.name !== "string" || !day.name.trim()) {
            return `overrides[${bi}].days[${dom}] needs a name.`;
          }
          const bad = badSteps(day.steps, `overrides[${bi}].days[${dom}].steps`);
          if (bad) return bad;
        }
      }
    }
  }

  if (!p.phases || typeof p.phases !== "object") return "phases must be an object.";
  const phaseNames = Object.keys(p.phases);
  if (!phaseNames.length) return "Program needs at least one phase.";
  if (phaseNames.length > 24) return "At most 24 phases.";
  for (const name of phaseNames) {
    const ph = p.phases[name];
    if (!ph || typeof ph !== "object") return `Phase "${name}" must be an object.`;
    for (const k of ["tempo", "label", "letter", "job", "rules"]) {
      if (ph[k] !== undefined && typeof ph[k] !== "string") return `Phase "${name}" ${k} must be a string.`;
    }
    // A phase may name its own weekdays, so months can differ from each other.
    if (ph.dayTypes !== undefined) {
      const bad = badDayTypes(ph.dayTypes, `Phase "${name}" dayTypes`);
      if (bad) return bad;
    }
    // The battery run on this phase's test days.
    if (ph.test !== undefined) {
      const bad = badSteps(ph.test, `Phase "${name}" test`);
      if (bad) return bad;
    }
    if (!ph.workouts || typeof ph.workouts !== "object") return `Phase "${name}" needs workouts.`;
    const keys = Object.keys(ph.workouts);
    if (!keys.length) return `Phase "${name}" needs at least one workout.`;
    if (keys.length > 32) return `Phase "${name}" has too many workouts.`;
    for (const k of keys) {
      const w = ph.workouts[k];
      if (!w || typeof w !== "object") return `Workout "${name}/${k}" must be an object.`;
      // Either prose or steps; steps win when both are present.
      if (w.steps !== undefined) {
        const bad = badSteps(w.steps, `Workout "${name}/${k}" steps`);
        if (bad) return bad;
      } else if (typeof w.main !== "string") {
        return `Workout "${name}/${k}" needs a main string or steps.`;
      }
      if (w.main !== undefined && typeof w.main !== "string") {
        return `Workout "${name}/${k}" main must be a string.`;
      }
      if (w.tip !== undefined && typeof w.tip !== "string") return `Workout "${name}/${k}" tip must be a string.`;
      for (const flag of ["pick", "office"]) {
        if (w[flag] !== undefined && typeof w[flag] !== "boolean") {
          return `Workout "${name}/${k}" ${flag} must be true or false.`;
        }
      }
      for (const id of extIds) {
        if (w[id] !== undefined && typeof w[id] !== "string") {
          return `Workout "${name}/${k}" extension "${id}" must be a string.`;
        }
      }
    }
  }

  // Every weekday must resolve to a workout in every phase, via its own key or "*".
  for (const name of phaseNames) {
    const ph = p.phases[name];
    if (ph.workouts["*"]) continue;
    const dt = ph.dayTypes || p.dayTypes;
    for (let d = 0; d < 7; d++) {
      const t = dt[String(d)];
      if (!ph.workouts[t]) return `Phase "${name}" has no workout for day type "${t}" and no "*" fallback.`;
    }
  }
  return null;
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
    // A claim may carry the starting program; verification ignores it.
    if (pathname === "/api/auth" && request.method === "POST") {
      const auth = await authenticate(request, env, { allowClaim: true });
      if (auth.error) return json({ ok: false, error: auth.error }, auth.status || 401);

      if (auth.claimed) {
        const body = await request.json().catch(() => ({}));
        if (body && body.program) {
          const bad = validateProgram(body.program);
          if (bad) return json({ ok: false, error: bad }, 400);
          await env.DAILY20.put(programKey(auth.profile), JSON.stringify(body.program));
        }
      }
      return json({ ok: true, claimed: auth.claimed, profile: auth.profile });
    }

    const auth = await authenticate(request, env);
    if (auth.error) return json({ error: auth.error }, auth.status || 401);
    const { profile } = auth;

    if (pathname === "/api/state" && request.method === "GET") {
      const [entries, program] = await Promise.all([
        loadEntries(env, profile),
        env.DAILY20.get(programKey(profile), "json"),
      ]);
      return json({ profile, entries, program: program || null });
    }

    if (pathname === "/api/program" && request.method === "PUT") {
      const body = await request.json().catch(() => null);
      const bad = validateProgram(body);
      if (bad) return json({ error: bad }, 400);
      await env.DAILY20.put(programKey(profile), JSON.stringify(body));
      return json({ ok: true, program: body });
    }

    // Same payload as /api/state, but as a file the browser will download.
    if (pathname === "/api/export" && request.method === "GET") {
      const [entries, program] = await Promise.all([
        loadEntries(env, profile),
        env.DAILY20.get(programKey(profile), "json"),
      ]);
      return json(
        { profile, exportedAt: new Date().toISOString(), program: program || null, entries },
        200,
        { "Content-Disposition": `attachment; filename="daily20-${profile}.json"` },
      );
    }

    if (pathname === "/api/log" && request.method === "POST") {
      const body = await request.json().catch(() => ({}));
      const { date, status, exts, loggedAt } = body;
      if (!DATE_RE.test(date || "")) return json({ error: "bad date" }, 400);
      if (!STATUSES.includes(status)) return json({ error: "bad status" }, 400);

      // Extensions are an open-ended {id: bool} map, since a program defines
      // its own tiers. Pre-v2 entries used fixed ext5/ext25 booleans.
      const cleanExts = {};
      if (exts && typeof exts === "object" && !Array.isArray(exts)) {
        for (const [k, v] of Object.entries(exts)) {
          if (/^[a-z0-9_]{1,16}$/.test(k) && v === true) cleanExts[k] = true;
        }
      }
      if (body.ext5 === true) cleanExts.ext5 = true;
      if (body.ext25 === true) cleanExts.ext25 = true;

      const entries = await loadEntries(env, profile);
      entries[date] = {
        status,
        exts: cleanExts,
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
