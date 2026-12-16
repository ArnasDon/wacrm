import { afterEach, describe, expect, it, vi } from "vitest";
import { saveConversationLeadStage } from "./save-lead-stage";

const ID = "11111111-1111-4111-8111-111111111111";
afterEach(() => vi.useRealTimers());

describe("saveConversationLeadStage", () => {
  it("uses the authenticated backend and returns only confirmed saved state", async () => {
    const fetcher = vi.fn<typeof fetch>().mockResolvedValue(Response.json({
      conversation: { id: ID, lead_stage: "ready_to_book" },
    }));
    expect(await saveConversationLeadStage(ID, "ready_to_book", fetcher)).toBe("ready_to_book");
    expect(fetcher).toHaveBeenCalledWith("/api/conversations/" + ID + "/lead-stage", expect.objectContaining({
      method: "PATCH", credentials: "same-origin",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ lead_stage: "ready_to_book" }),
      signal: expect.any(AbortSignal),
    }));
  });

  it.each([
    [503, "lead_stage_schema_missing", "lead_stage_schema_missing"],
    [409, "lead_stage_schema_mismatch", "lead_stage_schema_mismatch"],
    [401, null, "unauthorized"], [403, null, "access_denied"], [429, null, "rate_limited"],
    [403, "origin_not_allowed", "origin_not_allowed"],
    [403, "insufficient_role", "insufficient_role"],
    [403, "lead_stage_write_denied", "lead_stage_write_denied"],
    [404, "conversation_not_found", "conversation_not_found"], [500, null, "lead_stage_save_failed"],
  ])("propagates safe error codes for HTTP %s", async (status, code, expected) => {
    const fetcher = vi.fn<typeof fetch>().mockResolvedValue(Response.json({ code }, { status }));
    await expect(saveConversationLeadStage(ID, "ready_to_book", fetcher)).rejects.toMatchObject({ code: expected });
  });

  it.each([
    {}, { conversation: { id: "another-id", lead_stage: "ready_to_book" } },
    { conversation: { id: ID, lead_stage: "pending" } },
  ])("rejects unconfirmed success payload %j", async (payload) => {
    const fetcher = vi.fn<typeof fetch>().mockResolvedValue(Response.json(payload));
    await expect(saveConversationLeadStage(ID, "ready_to_book", fetcher)).rejects.toMatchObject({ code: "lead_stage_save_failed" });
  });

  it("handles non-JSON responses", async () => {
    const fetcher = vi.fn<typeof fetch>().mockResolvedValue(new Response("<html>Error</html>", { status: 502 }));
    await expect(saveConversationLeadStage(ID, "ready_to_book", fetcher)).rejects.toMatchObject({ code: "lead_stage_save_failed" });
  });

  it("handles offline/network failures without exposing raw errors", async () => {
    const fetcher = vi.fn<typeof fetch>().mockRejectedValue(new Error("private network details"));
    await expect(saveConversationLeadStage(ID, "ready_to_book", fetcher)).rejects.toMatchObject({ code: "lead_stage_save_failed" });
  });

  it("times out stalled requests", async () => {
    vi.useFakeTimers();
    const fetcher = vi.fn<typeof fetch>().mockImplementation((_input, init) => new Promise((_resolve, reject) => {
      init?.signal?.addEventListener("abort", () => reject(new Error("aborted")), { once: true });
    }));
    const pending = expect(saveConversationLeadStage(ID, "ready_to_book", fetcher)).rejects.toMatchObject({ code: "lead_stage_save_failed" });
    await vi.advanceTimersByTimeAsync(15_000);
    await pending;
    expect(vi.getTimerCount()).toBe(0);
  });
});
