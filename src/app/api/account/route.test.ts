import { beforeEach, describe, expect, it, vi } from "vitest";

import {
  createFakeSupabase,
  emptyFakeState,
  type FakeSupabaseState,
} from "@/lib/account-data/fake-supabase.test-helper";
import { __resetRateLimitForTests } from "@/lib/rate-limit";

const h = vi.hoisted(() => ({
  state: null as FakeSupabaseState | null,
  rpcCalls: [] as { name: string; args: Record<string, unknown> }[],
  rpcError: null as { code: string; message: string } | null,
  deletedUsers: [] as string[],
  authError: null as { code: string } | null,
}));

vi.mock("@/lib/supabase/server", () => ({
  createClient: async () => {
    if (!h.state) throw new Error("state not seeded");
    return createFakeSupabase(h.state);
  },
}));

vi.mock("@/lib/flows/admin-client", () => ({
  supabaseAdmin: () => {
    if (!h.state) throw new Error("state not seeded");
    const fake = createFakeSupabase(h.state);
    return {
      storage: fake.storage,
      rpc: async (name: string, args: Record<string, unknown>) => {
        h.rpcCalls.push({ name, args });
        return h.rpcError ? { data: null, error: h.rpcError } : { data: 1, error: null };
      },
      auth: {
        admin: {
          deleteUser: async (userId: string) => {
            h.deletedUsers.push(userId);
            return { data: null, error: h.authError };
          },
        },
      },
    };
  },
}));

import { DELETE } from "./route";

function seed(role: string): FakeSupabaseState {
  const state = emptyFakeState();
  state.userId = "user-a";
  state.tables = {
    profiles: [{ id: "p-a", user_id: "user-a", account_id: "acc-a", account_role: role }],
    accounts: [
      { id: "acc-a", name: "Alpha Ltd" },
      { id: "acc-b", name: "Beta" },
    ],
  };
  state.objects = {
    "chat-media": ["account-acc-a/1.jpg", "account-acc-b/2.jpg"],
    "flow-media": ["account-acc-a/3.png", "user-a/legacy.png"],
    avatars: ["user-a/avatar.png", "user-b/avatar.png"],
  };
  return state;
}

function del(body: unknown) {
  return DELETE(
    new Request("http://localhost/api/account", {
      method: "DELETE",
      headers: { "Content-Type": "application/json" },
      body: typeof body === "string" ? body : JSON.stringify(body),
    }),
  );
}

beforeEach(() => {
  __resetRateLimitForTests();
  vi.spyOn(console, "info").mockImplementation(() => {});
  h.state = seed("owner");
  h.rpcCalls = [];
  h.rpcError = null;
  h.deletedUsers = [];
  h.authError = null;
});

describe("DELETE /api/account", () => {
  it.each(["admin", "agent", "viewer"])("refuses a %s without deleting anything", async (role) => {
    h.state = seed(role);
    const res = await del({ confirmation: "Alpha Ltd" });
    expect(res.status).toBe(403);
    expect(h.rpcCalls).toEqual([]);
    expect(h.deletedUsers).toEqual([]);
  });

  it.each([
    [{ confirmation: "Alpha" }],
    [{ confirmation: "Beta" }],
    [{ confirmation: "alpha ltd" }],
    [{}],
    ["not json"],
  ])("refuses a confirmation that is not the account name (%j)", async (body) => {
    const res = await del(body);
    expect(res.status).toBe(400);
    expect(h.rpcCalls).toEqual([]);
  });

  it("deletes only the caller's own account, whatever the body names", async () => {
    const res = await del({
      confirmation: "Alpha Ltd",
      account_id: "acc-b",
      accountId: "acc-b",
      owner_user_id: "user-b",
    });
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ ok: true });
    expect(h.rpcCalls).toEqual([
      { name: "delete_account", args: { p_account_id: "acc-a", p_owner_user_id: "user-a" } },
    ]);
    expect(h.deletedUsers).toEqual(["user-a"]);
    expect(h.state?.objects).toEqual({
      "chat-media": ["account-acc-b/2.jpg"],
      "flow-media": [],
      avatars: ["user-b/avatar.png"],
    });
  });

  it("keeps the login and storage when the database refuses the deletion", async () => {
    vi.spyOn(console, "info").mockImplementation(() => {});
    h.rpcError = { code: "42501", message: "Only the account owner can delete the account" };
    const res = await del({ confirmation: "Alpha Ltd" });
    expect(res.status).toBe(500);
    expect(h.deletedUsers).toEqual([]);
    expect(h.state?.objects["chat-media"]).toContain("account-acc-a/1.jpg");
  });

  it("returns a 500 when the login cannot be deleted", async () => {
    h.authError = { code: "unexpected_failure" };
    const res = await del({ confirmation: "Alpha Ltd" });
    expect(res.status).toBe(500);
  });

  it("rate limits repeated attempts", async () => {
    for (let i = 0; i < 30; i += 1) await del({ confirmation: "wrong" });
    expect((await del({ confirmation: "Alpha Ltd" })).status).toBe(429);
  });
});
