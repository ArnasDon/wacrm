import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const rpc = vi.fn();
vi.mock("@supabase/supabase-js", () => ({
  createClient: () => ({ rpc }),
}));

import {
  __resetRateLimitForTests,
  checkMemoryRateLimit,
  checkRateLimit,
  getClientIp,
  rateLimitResponse,
} from "./rate-limit";

const OPTS = { limit: 3, windowMs: 60_000 };

describe("checkMemoryRateLimit", () => {
  beforeEach(() => {
    __resetRateLimitForTests();
  });

  it("permits the first request and decrements remaining", () => {
    const result = checkMemoryRateLimit("user:1", OPTS);
    expect(result).toMatchObject({
      success: true,
      remaining: 2,
      limit: 3,
    });
    expect(result.reset).toBeGreaterThan(Date.now());
  });

  it("permits exactly `limit` requests then rejects the next", () => {
    expect(checkMemoryRateLimit("user:1", OPTS).success).toBe(true);
    expect(checkMemoryRateLimit("user:1", OPTS).success).toBe(true);
    expect(checkMemoryRateLimit("user:1", OPTS).success).toBe(true);
    const over = checkMemoryRateLimit("user:1", OPTS);
    expect(over.success).toBe(false);
    expect(over.remaining).toBe(0);
  });

  it("keeps separate counters per key", () => {
    checkMemoryRateLimit("user:1", OPTS);
    checkMemoryRateLimit("user:1", OPTS);
    checkMemoryRateLimit("user:1", OPTS);
    // user:1 is at the cap, user:2 should still be unaffected.
    const other = checkMemoryRateLimit("user:2", OPTS);
    expect(other.success).toBe(true);
    expect(other.remaining).toBe(2);
  });

  it("opens a fresh window after `windowMs` elapses", () => {
    vi.useFakeTimers();
    try {
      const t0 = new Date("2026-05-01T00:00:00Z").getTime();
      vi.setSystemTime(t0);
      __resetRateLimitForTests();

      checkMemoryRateLimit("user:1", OPTS);
      checkMemoryRateLimit("user:1", OPTS);
      checkMemoryRateLimit("user:1", OPTS);
      expect(checkMemoryRateLimit("user:1", OPTS).success).toBe(false);

      // Jump just past the window.
      vi.setSystemTime(t0 + OPTS.windowMs + 1);
      const refreshed = checkMemoryRateLimit("user:1", OPTS);
      expect(refreshed.success).toBe(true);
      expect(refreshed.remaining).toBe(2);
    } finally {
      vi.useRealTimers();
    }
  });
});

describe("rateLimitResponse", () => {
  it("returns a 429 with retry / X-RateLimit headers", async () => {
    const reset = Date.now() + 30_000;
    const res = rateLimitResponse({
      success: false,
      remaining: 0,
      reset,
      limit: 60,
    });
    expect(res.status).toBe(429);
    expect(res.headers.get("X-RateLimit-Limit")).toBe("60");
    expect(res.headers.get("X-RateLimit-Remaining")).toBe("0");
    expect(Number(res.headers.get("Retry-After"))).toBeGreaterThan(0);
    const body = (await res.json()) as { error: string };
    expect(body.error).toMatch(/rate limit/i);
  });

  it("clamps Retry-After to a minimum of 1 second", () => {
    // Reset already in the past — the ceiling math would otherwise give 0.
    const res = rateLimitResponse({
      success: false,
      remaining: 0,
      reset: Date.now() - 5_000,
      limit: 10,
    });
    expect(Number(res.headers.get("Retry-After"))).toBeGreaterThanOrEqual(1);
  });
});

describe("RATE_LIMITS presets", () => {
  it("send and broadcast are budgeted per minute", async () => {
    __resetRateLimitForTests();
    // Importing here so the presets stay close to their assertions.
    const { RATE_LIMITS } = await import("./rate-limit");
    expect(RATE_LIMITS.send.windowMs).toBe(60_000);
    expect(RATE_LIMITS.broadcast.windowMs).toBe(60_000);
  });

  it("the broadcast budget carries a campaign's per-batch call pattern", async () => {
    __resetRateLimitForTests();
    const { RATE_LIMITS } = await import("./rate-limit");
    // A campaign is NOT one call: the wizard posts a batch of 10
    // recipients roughly every 1–2 s, so it needs ~45+ calls of headroom
    // per minute. Sized below that, every batch past the cap comes back
    // 429 and its recipients are written off as failed (issue #472).
    expect(RATE_LIMITS.broadcast.limit).toBeGreaterThanOrEqual(45);
  });
});

afterEach(() => {
  __resetRateLimitForTests();
});

describe("getClientIp", () => {
  const req = (headers: Record<string, string>) =>
    new Request("https://x.test/api/invitations/t/peek", { headers });

  it("prefers x-real-ip over x-forwarded-for", () => {
    expect(
      getClientIp(req({ "x-real-ip": "203.0.113.7", "x-forwarded-for": "1.1.1.1" })),
    ).toBe("203.0.113.7");
  });

  it("uses the rightmost x-forwarded-for hop, which the last proxy appended", () => {
    expect(
      getClientIp(req({ "x-forwarded-for": "6.6.6.6, 198.51.100.4" })),
    ).toBe("198.51.100.4");
  });

  it("cannot be rotated by a client-supplied leftmost entry", () => {
    const first = getClientIp(req({ "x-forwarded-for": "10.0.0.1, 198.51.100.4" }));
    const second = getClientIp(req({ "x-forwarded-for": "10.0.0.2, 198.51.100.4" }));
    expect(first).toBe(second);
  });

  it("ignores empty hops and blank headers", () => {
    expect(getClientIp(req({ "x-forwarded-for": "198.51.100.4, " }))).toBe(
      "198.51.100.4",
    );
    expect(getClientIp(req({ "x-real-ip": "  ", "x-forwarded-for": " , " }))).toBe(
      "unknown",
    );
  });

  it("falls back to a constant with no proxy headers", () => {
    expect(getClientIp(req({}))).toBe("unknown");
  });
});

describe("checkRateLimit (shared store)", () => {
  const saved = { ...process.env };
  beforeEach(() => {
    __resetRateLimitForTests();
    rpc.mockReset();
    process.env.NEXT_PUBLIC_SUPABASE_URL = "https://x.supabase.co";
    process.env.SUPABASE_SERVICE_ROLE_KEY = "service";
    delete process.env.RATE_LIMIT_STORE;
    vi.spyOn(console, "warn").mockImplementation(() => {});
  });
  afterEach(() => {
    process.env = { ...saved };
  });

  it("counts in Postgres so every instance shares one budget", async () => {
    rpc.mockResolvedValue({ data: { allowed: false, remaining: 0, reset_ms: 1_900_000_000_000 }, error: null });
    const r = await checkRateLimit("promo:u1", OPTS);
    expect(rpc).toHaveBeenCalledWith("rate_limit_hit", { p_key: "promo:u1", p_limit: 3, p_window_ms: 60_000 });
    expect(r).toEqual({ success: false, remaining: 0, reset: 1_900_000_000_000, limit: 3 });
  });

  it("falls back to in-process counting when the database fails, then skips it for a while", async () => {
    rpc.mockResolvedValue({ data: null, error: { message: "function rate_limit_hit does not exist" } });
    expect((await checkRateLimit("k", OPTS)).success).toBe(true);
    expect((await checkRateLimit("k", OPTS)).success).toBe(true);
    expect((await checkRateLimit("k", OPTS)).success).toBe(true);
    expect((await checkRateLimit("k", OPTS)).success).toBe(false);
    expect(rpc).toHaveBeenCalledTimes(1);
  });

  it("stays in-process without a service key or with RATE_LIMIT_STORE=memory", async () => {
    process.env.RATE_LIMIT_STORE = "memory";
    await checkRateLimit("k", OPTS);
    delete process.env.RATE_LIMIT_STORE;
    delete process.env.SUPABASE_SERVICE_ROLE_KEY;
    __resetRateLimitForTests();
    await checkRateLimit("k", OPTS);
    expect(rpc).not.toHaveBeenCalled();
  });
});
