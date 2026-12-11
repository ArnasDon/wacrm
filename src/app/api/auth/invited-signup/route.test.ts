import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

type CreateStatus = "created" | "exists" | "weak_password" | "failed";
type RedeemStatus = "redeemed" | "invite_unavailable" | "user_not_eligible" | "failed";

const h = vi.hoisted(() => ({
  inviteAccepted: false,
  peekSaysRedeemable: null as boolean | null,
  createStatus: "created" as CreateStatus,
  redeemOverride: null as RedeemStatus | null,
  created: [] as string[],
  redeemed: [] as string[],
  discarded: [] as string[],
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
    isInvitationRedeemable: vi.fn(async () => h.peekSaysRedeemable ?? !h.inviteAccepted),
    createInvitedUser: vi.fn(async () => {
      if (h.createStatus !== "created") return { status: h.createStatus };
      const userId = `user-${h.created.length + 1}`;
      h.created.push(userId);
      return { status: "created", userId };
    }),
    redeemInvitationForNewUser: vi.fn(async (_admin: unknown, _token: string, userId: string) => {
      if (h.redeemOverride) return h.redeemOverride;
      if (h.inviteAccepted) return "invite_unavailable";
      h.inviteAccepted = true;
      h.redeemed.push(userId);
      return "redeemed";
    }),
    discardNewUser: vi.fn(async (_admin: unknown, userId: string) => {
      h.discarded.push(userId);
    }),
  };
});

vi.mock("@/lib/rate-limit", () => ({
  checkRateLimit: () => ({ success: !h.rateLimited }),
  getClientIp: () => "203.0.113.7",
  rateLimitResponse: () => Response.json({ error: "limited" }, { status: 429 }),
  RATE_LIMITS: {
    invitedSignupIp: { limit: 5, windowMs: 600_000 },
    invitedSignupInvite: { limit: 3, windowMs: 3_600_000 },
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
  h.inviteAccepted = false;
  h.peekSaysRedeemable = null;
  h.createStatus = "created";
  h.redeemOverride = null;
  h.created = [];
  h.redeemed = [];
  h.discarded = [];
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
    expect(h.created).toHaveLength(0);
  });

  it("creates the user and redeems the invite for that user in the same request", async () => {
    const res = await post(body);
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ ok: true });
    expect(h.redeemed).toEqual(["user-1"]);
    expect(h.discarded).toHaveLength(0);
  });

  it("refuses a second sign-up with the same invite", async () => {
    await post(body);
    const res = await post({ ...body, email: "second@example.com" });
    expect(res.status).toBe(403);
    expect(h.created).toEqual(["user-1"]);
    expect(h.redeemed).toEqual(["user-1"]);
  });

  it("deletes the created user when the invite is taken between check and redeem", async () => {
    h.peekSaysRedeemable = true;
    h.inviteAccepted = true;
    const res = await post(body);
    expect(res.status).toBe(403);
    expect(h.created).toEqual(["user-1"]);
    expect(h.discarded).toEqual(["user-1"]);
    expect(h.redeemed).toHaveLength(0);
  });

  it("deletes the created user and returns 500 when redemption errors", async () => {
    h.redeemOverride = "failed";
    const res = await post(body);
    expect(res.status).toBe(500);
    expect(h.discarded).toEqual(["user-1"]);
  });

  it("answers an existing email like a new one without redeeming the invite", async () => {
    h.createStatus = "exists";
    const res = await post(body);
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ ok: true });
    expect(h.redeemed).toHaveLength(0);
    expect(h.inviteAccepted).toBe(false);
  });

  it("refuses an invite that is used, expired or unknown", async () => {
    h.peekSaysRedeemable = false;
    const res = await post(body);
    expect(res.status).toBe(403);
    expect(h.created).toHaveLength(0);
  });

  it("rejects a body without an invite token", async () => {
    const res = await post({ ...body, inviteToken: undefined });
    expect(res.status).toBe(400);
    expect(h.created).toHaveLength(0);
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
    expect(h.created).toHaveLength(0);
  });

  it("maps a weak password to 400", async () => {
    h.createStatus = "weak_password";
    const res = await post(body);
    expect(res.status).toBe(400);
  });

  it("maps a user-creation failure to a generic 500", async () => {
    h.createStatus = "failed";
    const res = await post(body);
    expect(res.status).toBe(500);
    expect(JSON.stringify(await res.json())).not.toContain("createUser");
  });
});
