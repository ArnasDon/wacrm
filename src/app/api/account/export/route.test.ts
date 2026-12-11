import { beforeEach, describe, expect, it, vi } from "vitest";

import {
  createFakeSupabase,
  emptyFakeState,
  type FakeSupabaseState,
} from "@/lib/account-data/fake-supabase.test-helper";
import { __resetRateLimitForTests } from "@/lib/rate-limit";

const h = vi.hoisted(() => ({ state: null as FakeSupabaseState | null }));

vi.mock("@/lib/supabase/server", () => ({
  createClient: async () => {
    if (!h.state) throw new Error("state not seeded");
    return createFakeSupabase(h.state);
  },
}));

import { GET } from "./route";

function seed(role: string): FakeSupabaseState {
  const state = emptyFakeState();
  state.userId = "user-a";
  state.tables = {
    profiles: [
      { id: "p-a", user_id: "user-a", account_id: "acc-a", account_role: role },
      { id: "p-b", user_id: "user-b", account_id: "acc-b", account_role: "owner" },
    ],
    accounts: [
      { id: "acc-a", name: "Alpha" },
      { id: "acc-b", name: "Beta" },
    ],
    contacts: [
      { id: "c-a", account_id: "acc-a", name: "Ana", phone: "+1555" },
      { id: "c-b", account_id: "acc-b", name: "Ben", phone: "+4477" },
    ],
    ai_configs: [{ id: "ai-a", account_id: "acc-a", api_key: "enc:provider-key" }],
  };
  return state;
}

function get(query = "") {
  return GET(new Request(`http://localhost/api/account/export${query}`));
}

beforeEach(() => {
  __resetRateLimitForTests();
  vi.spyOn(console, "info").mockImplementation(() => {});
  h.state = seed("admin");
});

describe("GET /api/account/export", () => {
  it.each(["agent", "viewer"])("refuses a %s", async (role) => {
    h.state = seed(role);
    const res = await get();
    expect(res.status).toBe(403);
    expect(h.state.queries.map((q) => q.table)).toEqual(["profiles", "accounts"]);
  });

  it("refuses a caller without a session", async () => {
    h.state = { ...seed("owner"), userId: null };
    const res = await get();
    expect(res.status).toBe(401);
  });

  it.each(["admin", "owner"])("streams a JSON download for an %s", async (role) => {
    h.state = seed(role);
    const res = await get();
    expect(res.status).toBe(200);
    expect(res.headers.get("Content-Type")).toBe("application/json; charset=utf-8");
    expect(res.headers.get("Content-Disposition")).toMatch(/^attachment; filename="wacrm-export-\d{4}-\d{2}-\d{2}\.json"$/);
    expect(res.headers.get("Cache-Control")).toBe("private, no-store");
    const text = await res.text();
    const doc = JSON.parse(text);
    expect(doc.account_id).toBe("acc-a");
    expect(doc.tables.contacts.map((c: { id: string }) => c.id)).toEqual(["c-a"]);
    expect(text).not.toContain("Beta");
    expect(text).not.toContain("enc:provider-key");
  });

  it("streams the contacts CSV for the caller's account only", async () => {
    const res = await get("?format=contacts-csv");
    expect(res.status).toBe(200);
    expect(res.headers.get("Content-Type")).toBe("text/csv; charset=utf-8");
    const csv = await res.text();
    expect(csv).toContain("c-a,Ana,+1555");
    expect(csv).not.toContain("Ben");
  });

  it("rejects an unknown format", async () => {
    const res = await get("?format=zip");
    expect(res.status).toBe(400);
  });

  it("allows three exports per hour per account and format", async () => {
    for (let i = 0; i < 3; i += 1) {
      const res = await get();
      expect(res.status).toBe(200);
      await res.text();
    }
    expect((await get()).status).toBe(429);
    expect((await get("?format=contacts-csv")).status).toBe(200);
  });
});
