import { beforeEach, describe, expect, it, vi } from "vitest";
import { PATCH } from "./route";

const mocks = vi.hoisted(() => ({
  getCurrentAccount: vi.fn(),
  from: vi.fn(),
  rateLimit: vi.fn(),
}));

vi.mock("@/lib/auth/account", () => ({
  getCurrentAccount: mocks.getCurrentAccount,
  toErrorResponse: (error: { status?: number }) => Response.json(
    { error: "Request failed" }, { status: error.status ?? 500 },
  ),
}));
vi.mock("@/lib/rate-limit", () => ({
  checkRateLimit: mocks.rateLimit,
  RATE_LIMITS: { send: { limit: 60, windowMs: 60_000 } },
  rateLimitResponse: () => Response.json({ code: "rate_limited" }, { status: 429 }),
}));

const ID = "11111111-1111-4111-8111-111111111111";
const ACCOUNT = "22222222-2222-4222-8222-222222222222";
const query = {
  select: vi.fn(),
  eq: vi.fn(),
  update: vi.fn(),
  maybeSingle: vi.fn(),
};

function request(body: unknown = { lead_stage: "ready_to_book" }, headers: Record<string, string> = {}) {
  return new Request("http://localhost:3010/api/conversations/" + ID + "/lead-stage", {
    method: "PATCH",
    headers: { "Content-Type": "application/json", ...headers },
    body: JSON.stringify(body),
  });
}

function invoke(input = request(), id = ID) {
  return PATCH(input, { params: Promise.resolve({ conversationId: id }) });
}

beforeEach(() => {
  vi.clearAllMocks();
  mocks.getCurrentAccount.mockReset();
  mocks.getCurrentAccount.mockResolvedValue({
    supabase: { from: mocks.from }, accountId: ACCOUNT, userId: "agent-1", role: "agent",
  });
  mocks.from.mockReturnValue(query);
  mocks.rateLimit.mockReturnValue({ success: true });
  query.select.mockReturnValue(query);
  query.eq.mockReturnValue(query);
  query.update.mockReturnValue(query);
  query.maybeSingle.mockReset();
  query.maybeSingle.mockResolvedValueOnce({ data: { id: ID }, error: null });
  query.maybeSingle.mockResolvedValueOnce({ data: { id: ID, lead_stage: "ready_to_book" }, error: null });
});

describe("PATCH conversation lead stage", () => {
  it("rejects a real viewer role with a distinct error", async () => {
    mocks.getCurrentAccount.mockResolvedValue({ supabase: { from: mocks.from }, accountId: ACCOUNT, userId: "viewer-1", role: "viewer" });
    const response = await invoke();
    expect(response.status).toBe(403);
    expect(await response.json()).toEqual({ code: "insufficient_role" });
    expect(mocks.from).not.toHaveBeenCalled();
  });

  it("accepts the browser Host origin when Next uses an internal URL", async () => {
    const response = await invoke(request(undefined, { origin: "http://127.0.0.1:3010", host: "127.0.0.1:3010" }));
    expect(response.status).toBe(200);
  });

  it("accepts the configured production origin behind a reverse proxy", async () => {
    vi.stubEnv("NEXT_PUBLIC_SITE_URL", "https://crm.bookizap.com");
    try {
      const response = await invoke(request(undefined, { origin: "https://crm.bookizap.com" }));
      expect(response.status).toBe(200);
    } finally { vi.unstubAllEnvs(); }
  });

  it("keeps a mismatched origin distinct from a role failure", async () => {
    const response = await invoke(request(undefined, { origin: "http://127.0.0.1:3010" }));
    expect(response.status).toBe(403);
    expect(await response.json()).toEqual({ code: "origin_not_allowed" });
  });

  it.each([
    "pending", "interested_to_join", "interested_to_book", "ready_to_book",
    "ready_to_join", "booking_follow_up", "joining_follow_up",
  ])("saves %s without changing chat status", async (stage) => {
    query.maybeSingle.mockReset();
    query.maybeSingle.mockResolvedValueOnce({ data: { id: ID }, error: null });
    query.maybeSingle.mockResolvedValueOnce({ data: { id: ID, lead_stage: stage }, error: null });
    const response = await invoke(request({ lead_stage: stage }, { origin: "http://localhost:3010" }));
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ conversation: { id: ID, lead_stage: stage } });
    expect(mocks.getCurrentAccount).toHaveBeenCalledOnce();
    expect(query.update).toHaveBeenCalledExactlyOnceWith({ lead_stage: stage });
    expect(query.eq.mock.calls).toEqual([
      ["id", ID], ["account_id", ACCOUNT], ["id", ID], ["account_id", ACCOUNT],
    ]);
    expect(response.headers.get("Cache-Control")).toBe("no-store");
  });

  it.each([401, 403])("rejects unauthenticated or insufficient-role access (%s)", async (status) => {
    mocks.getCurrentAccount.mockRejectedValue({ status });
    expect((await invoke()).status).toBe(status);
    expect(mocks.from).not.toHaveBeenCalled();
  });

  it("does not update conversations absent from the caller's account", async () => {
    query.maybeSingle.mockReset();
    query.maybeSingle.mockResolvedValueOnce({ data: null, error: null });
    expect((await invoke()).status).toBe(404);
    expect(query.eq).toHaveBeenCalledWith("account_id", ACCOUNT);
    expect(query.update).not.toHaveBeenCalled();
  });

  it.each([
    null, [], "ready_to_book", {}, { lead_stage: null }, { lead_stage: "open" },
    { lead_stage: "invalid" }, { lead_stage: "ready_to_book", status: "closed" },
    { lead_stage: "ready_to_book", account_id: ACCOUNT },
  ])("rejects invalid or mass-assignment payload %j", async (body) => {
    expect((await invoke(request(body))).status).toBe(400);
    expect(mocks.from).not.toHaveBeenCalled();
  });

  it("rejects malformed JSON", async () => {
    const input = new Request("http://localhost:3010/api/conversations/" + ID + "/lead-stage", {
      method: "PATCH", headers: { "Content-Type": "application/json" }, body: "{broken",
    });
    expect((await invoke(input)).status).toBe(400);
    expect(query.update).not.toHaveBeenCalled();
  });

  it("rejects invalid IDs before querying the database", async () => {
    expect((await invoke(request(), "id.or(account_id.eq.anything)" )).status).toBe(400);
    expect(mocks.from).not.toHaveBeenCalled();
  });

  it("requires JSON content type", async () => {
    expect((await invoke(request(undefined, { "Content-Type": "text/plain" }))).status).toBe(415);
    expect(query.update).not.toHaveBeenCalled();
  });

  it.each([
    { origin: "https://other.example" }, { "sec-fetch-site": "cross-site" }, { origin: "null" },
  ] as Record<string, string>[])("blocks cross-site requests %j", async (headers) => {
    expect((await invoke(request(undefined, headers))).status).toBe(403);
    expect(mocks.from).not.toHaveBeenCalled();
  });

  it("rate limits before database work", async () => {
    mocks.rateLimit.mockReturnValue({ success: false });
    expect((await invoke()).status).toBe(429);
    expect(mocks.from).not.toHaveBeenCalled();
  });

  it.each(["42703", "PGRST204"])("reports missing schema without leaking internals (%s)", async (code) => {
    query.maybeSingle.mockReset();
    query.maybeSingle.mockResolvedValueOnce({ data: { id: ID }, error: null });
    query.maybeSingle.mockResolvedValueOnce({ data: null, error: { code, message: "lead_stage column missing; private details" } });
    const response = await invoke();
    expect(response.status).toBe(503);
    expect(await response.json()).toEqual({ code: "lead_stage_schema_missing" });
  });

  it.each([
    ["42501", 403, "lead_stage_write_denied"], ["23514", 409, "lead_stage_schema_mismatch"],
    ["XX000", 500, "lead_stage_save_failed"],
  ])("maps database error %s safely", async (code, status, expected) => {
    query.maybeSingle.mockReset();
    query.maybeSingle.mockResolvedValueOnce({ data: { id: ID }, error: null });
    query.maybeSingle.mockResolvedValueOnce({ data: null, error: { code, message: "private details" } });
    const response = await invoke();
    expect(response.status).toBe(status);
    expect(await response.json()).toEqual({ code: expected });
  });

  it("does not claim success if the row disappears during the save", async () => {
    query.maybeSingle.mockReset();
    query.maybeSingle.mockResolvedValueOnce({ data: { id: ID }, error: null });
    query.maybeSingle.mockResolvedValueOnce({ data: null, error: null });
    expect((await invoke()).status).toBe(404);
  });

  it("stops on lookup errors", async () => {
    query.maybeSingle.mockReset();
    query.maybeSingle.mockResolvedValueOnce({ data: null, error: { code: "XX000" } });
    expect((await invoke()).status).toBe(500);
    expect(query.update).not.toHaveBeenCalled();
  });
});
