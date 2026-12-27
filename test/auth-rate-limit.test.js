import { describe, expect, it } from "vitest";
import { authenticate } from "../src/worker.js";

// Mirrors the worker's own hashing so a test can construct a profile whose
// stored hash a known PIN actually matches.
async function hash(pin, salt) {
  const bytes = new TextEncoder().encode(`${salt}:${pin}`);
  const digest = await crypto.subtle.digest("SHA-256", bytes);
  return [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, "0")).join("");
}

const SALT = "fixed-salt";
const GOOD_PIN = "correct-horse";

async function storedProfile() {
  return { salt: SALT, hash: await hash(GOOD_PIN, SALT) };
}

// Records every key it was asked about, so a test can assert the limiter was
// not consulted at all on the success path.
function limiter(allow = true) {
  const calls = [];
  return {
    calls,
    limit: async ({ key }) => {
      calls.push(key);
      return { success: allow };
    },
  };
}

function env({ stored, byProfile, byIp } = {}) {
  const e = {
    DAILY20: { get: async () => stored ?? null, put: async () => {} },
  };
  if (byProfile) e.AUTH_FAILS_BY_PROFILE = byProfile;
  if (byIp) e.AUTH_FAILS_BY_IP = byIp;
  return e;
}

const req = (profile, pin, ip = "203.0.113.7") =>
  new Request("https://example.test/api/state", {
    headers: { "X-Profile": profile, "X-Pin": pin, "CF-Connecting-IP": ip },
  });

describe("the limiter is only consumed by a wrong PIN", () => {
  it("does not touch either limiter when the PIN is correct", async () => {
    const p = limiter();
    const i = limiter();
    const r = await authenticate(req("rob", GOOD_PIN), env({ stored: await storedProfile(), byProfile: p, byIp: i }));
    expect(r.profile).toBe("rob");
    expect(r.error).toBeUndefined();
    expect(p.calls).toEqual([]);
    expect(i.calls).toEqual([]);
  });

  it("does not touch either limiter when the request is malformed", async () => {
    const p = limiter();
    const i = limiter();
    // Too-short PIN is rejected before anything is looked up.
    await authenticate(req("rob", "short"), env({ stored: await storedProfile(), byProfile: p, byIp: i }));
    expect(p.calls).toEqual([]);
    expect(i.calls).toEqual([]);
  });

  it("consumes both limiters on a wrong PIN", async () => {
    const p = limiter();
    const i = limiter();
    await authenticate(req("rob", "wrong-pin-here"), env({ stored: await storedProfile(), byProfile: p, byIp: i }));
    expect(p.calls).toEqual(["rob"]);
    expect(i.calls).toEqual(["203.0.113.7"]);
  });
});

describe("what the caller gets back", () => {
  it("returns the ordinary rejection while under the limit", async () => {
    const r = await authenticate(
      req("rob", "wrong-pin-here"),
      env({ stored: await storedProfile(), byProfile: limiter(true), byIp: limiter(true) })
    );
    expect(r.error).toBe("That name is already taken by a different PIN.");
    expect(r.status).toBeUndefined(); // caller falls back to 401
  });

  it("returns 429 once the per-profile limit trips", async () => {
    const r = await authenticate(
      req("rob", "wrong-pin-here"),
      env({ stored: await storedProfile(), byProfile: limiter(false), byIp: limiter(true) })
    );
    expect(r.status).toBe(429);
    expect(r.error).toBe("Too many attempts. Wait a minute and try again.");
  });

  it("returns 429 once the per-IP limit trips, even on an untouched profile", async () => {
    const r = await authenticate(
      req("rob", "wrong-pin-here"),
      env({ stored: await storedProfile(), byProfile: limiter(true), byIp: limiter(false) })
    );
    expect(r.status).toBe(429);
  });

  it("still lets the correct PIN through while another profile is being attacked", async () => {
    // Per-profile budget is keyed by profile, so one profile under attack must
    // not lock out a different one. The success path never consults it anyway.
    const r = await authenticate(
      req("rob", GOOD_PIN),
      env({ stored: await storedProfile(), byProfile: limiter(false), byIp: limiter(false) })
    );
    expect(r.profile).toBe("rob");
    expect(r.error).toBeUndefined();
  });
});

describe("when the bindings are absent", () => {
  it("fails open rather than locking everyone out", async () => {
    // Local dev and tests run without the rate limit bindings configured. A
    // missing binding must not become a 429 on every wrong PIN, and must never
    // throw.
    const r = await authenticate(req("rob", "wrong-pin-here"), env({ stored: await storedProfile() }));
    expect(r.error).toBe("That name is already taken by a different PIN.");
    expect(r.status).toBeUndefined();
  });

  it("still authenticates a correct PIN", async () => {
    const r = await authenticate(req("rob", GOOD_PIN), env({ stored: await storedProfile() }));
    expect(r.profile).toBe("rob");
  });
});

describe("claiming an unused name is unaffected", () => {
  it("claims without consulting the limiter", async () => {
    const p = limiter();
    const i = limiter();
    const r = await authenticate(req("newbie", "brand-new-pin"), env({ byProfile: p, byIp: i }), {
      allowClaim: true,
    });
    expect(r.claimed).toBe(true);
    expect(p.calls).toEqual([]);
    expect(i.calls).toEqual([]);
  });
});
