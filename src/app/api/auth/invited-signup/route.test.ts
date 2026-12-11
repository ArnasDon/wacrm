import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const h = vi.hoisted(() => ({
  redeemable: true,
  createResult: "created" as "created" | "exists" | "weak_password" | "failed",
  createCalls: 0,
  rateLimited: false,
}));

vi.mock("@/lib/supabase/server", () => ({
  createClient: vi.fn(async () => ({})),
}));

vi.mock("@/lib/flows/admin-client", () => ({
  supabaseAdmin: vi.fn(() => ({})),
}));

vi.mock("@/lib/auth/invited-signup", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/auth/invited-signup")>();
  return {
    ...actual,
    isInvitationRedeemable: vi.fn(async () => h.redeemable),
    createInvitedUser: vi.fn(async () => {
      h.createCalls += 1;
      return h.createResult;
    }),
  };
});

vi.mock("@/lib/rate-limit", () => ({
  checkRateLimit: () => ({ success: !h.rateLimited }),
  getClientIp: () => "203.0.113.7",
  rateLimitResponse: () => Response.json({ error: "limited" }, { status: 429 }),
  RATE_LIMITS: {
    invitedSignupIp: { limit: 5, windowMs: 600_000 },
    invitedSignupInvite: { limit: 10, windowMs: 3_600_000 },
  },
}));

import { POST } from "./route";

const body = {
  inviteToken: "AbCdEfGhIjKlMnOpQrStUvWxYz0123456789_-abcde",
  email: "person@example.com",
  password: "secret-pass",
  fullName: "Ada Lovelace",
};

function post(payload: unknown) {
  return POST(
    new Request("http://localhost/api/auth/invited-signup", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(payload),
    }),
  );
}

beforeEach(() => {
  vi.stubEnv("SIGNUP_ENABLED", "false");
  h.redeemable = true;
  h.createResult = "created";
  h.createCalls = 0;
  h.rateLimited = false;
});

afterEach(() => {
  vi.unstubAllEnvs();
});

describe("POST /api/auth/invited-signup", () => {
  it("does not exist while sign-ups are open", async () => {
    vi.stubEnv("SIGNUP_ENABLED", "true");
    const res = await post(body);
    expect(res.status).toBe(404);
    expect(h.createCalls).toBe(0);
  });

  it("creates the user for a redeemable invite", async () => {
    const res = await post(body);
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ ok: true });
    expect(h.createCalls).toBe(1);
  });

  it("answers an existing email exactly like a new one", async () => {
    h.createResult = "exists";
    const res = await post(body);
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ ok: true });
  });

  it("refuses an invite that is used, expired or unknown", async () => {
    h.redeemable = false;
    const res = await post(body);
    expect(res.status).toBe(403);
    expect(h.createCalls).toBe(0);
  });

  it("rejects a body without an invite token", async () => {
    const res = await post({ ...body, inviteToken: undefined });
    expect(res.status).toBe(400);
    expect(h.createCalls).toBe(0);
  });

  it("rejects a non-JSON body", async () => {
    const res = await POST(
      new Request("http://localhost/api/auth/invited-signup", {
        method: "POST",
        body: "not json",
      }),
    );
    expect(res.status).toBe(400);
  });

  it("returns 429 when rate limited", async () => {
    h.rateLimited = true;
    const res = await post(body);
    expect(res.status).toBe(429);
    expect(h.createCalls).toBe(0);
  });

  it("maps a weak password to 400", async () => {
    h.createResult = "weak_password";
    const res = await post(body);
    expect(res.status).toBe(400);
  });

  it("maps an unexpected failure to a generic 500", async () => {
    h.createResult = "failed";
    const res = await post(body);
    expect(res.status).toBe(500);
    expect(JSON.stringify(await res.json())).not.toContain("createUser");
  });
});
