import { describe, it, expect, beforeEach, vi } from "vitest";
import { AccountConflictError } from "@/lib/db/repositories/account-errors";

vi.mock("@/lib/webhooks/pinned-fetch", () => ({
  pinnedFetch: (url: string, init: RequestInit) => globalThis.fetch(url, init),
  isBlockedDestinationError: () => false,
}));

const h = vi.hoisted(() => ({
  state: {
    owned: null as { id: string; tag_ids?: string[] } | null,
    ownedCustomField: null as { id: string } | null,
    ownedConversation: null as { id: string } | null,
    automations: [] as Record<string, unknown>[],
    steps: [] as Record<string, unknown>[],
    automationListCalls: 0,
    contactLookupCalls: 0,
    conversationLookupCalls: 0,
    updateCalls: [] as { accountId: string; id: string; patch: Record<string, unknown> }[],
    customValueCalls: [] as { accountId: string; contactId: string; values: Record<string, string> }[],
    logInserts: [] as Record<string, unknown>[],
    logUpdates: [] as Record<string, unknown>[],
    pending: [] as Record<string, unknown>[],
    pendingUpdateError: null as Error | null,
    pendingInsertError: null as Error | null,
    pendingInsertErrorsOnce: [] as Error[],
  },
}));

function hydrateAutomation(row: Record<string, unknown>) {
  return {
    ...row,
    steps: h.state.steps
      .filter((s) => s.automation_id === row.id)
      .sort((a, b) => (a.position as number) - (b.position as number)),
  };
}

vi.mock("@/lib/db/repositories/automation.repo", () => ({
  listActiveAutomationsForTrigger: vi.fn(
    async (accountId: string, triggerType: string) => {
      h.state.automationListCalls++;
      return h.state.automations
        .filter(
          (a) =>
            a.account_id === accountId &&
            a.is_active &&
            a.trigger_type === triggerType,
        )
        .map(hydrateAutomation);
    },
  ),
  getAutomationById: vi.fn(async (accountId: string, id: string) => {
    const row = h.state.automations.find(
      (a) => a.account_id === accountId && a.id === id,
    );
    return row ? hydrateAutomation(row) : null;
  }),
  incrementAutomationExecutionCount: vi.fn(async () => {}),
  createAutomationLog: vi.fn(
    async (_accountId: string, _userId: string, input: Record<string, unknown>) => {
      const id = `log${h.state.logInserts.length + 1}`;
      h.state.logInserts.push({
        id,
        status: input.status,
        steps_executed: input.stepsExecuted ?? [],
        error_message: input.errorMessage ?? null,
      });
      return { _id: id };
    },
  ),
  updateAutomationLog: vi.fn(
    async (_accountId: string, _logId: string, patch: Record<string, unknown>) => {
      const mapped: Record<string, unknown> = {};
      if ("status" in patch) mapped.status = patch.status;
      if ("errorMessage" in patch) mapped.error_message = patch.errorMessage;
      h.state.logUpdates.push(mapped);
    },
  ),
  appendAutomationLogResults: vi.fn(
    async (
      _accountId: string,
      _logId: string,
      results: unknown[],
      status: string | null,
      errorMessage: string | null,
    ) => {
      const mapped: Record<string, unknown> = { steps_executed: results };
      if (status !== null) mapped.status = status;
      if (errorMessage !== null) mapped.error_message = errorMessage;
      h.state.logUpdates.push(mapped);
    },
  ),
  supersedePendingExecutions: vi.fn(
    async (
      accountId: string,
      filter: {
        automationId?: string;
        contactId: string;
        parkedStepId?: string;
        status: string;
      },
    ) => {
      if (h.state.pendingUpdateError) throw h.state.pendingUpdateError;
      const retired: { logId: string | null }[] = [];
      for (const row of h.state.pending) {
        if (
          row.accountId === accountId &&
          row.contactId === filter.contactId &&
          row.status === filter.status &&
          (!filter.automationId || row.automationId === filter.automationId) &&
          (!filter.parkedStepId || row.parkedStepId === filter.parkedStepId)
        ) {
          row.status = "superseded";
          retired.push({ logId: (row.logId as string | null) ?? null });
        }
      }
      return retired;
    },
  ),
  parkPendingAutomationExecution: vi.fn(
    async (accountId: string, userId: string, input: Record<string, unknown>) => {
      if (h.state.pendingInsertError) throw h.state.pendingInsertError;
      if (h.state.pendingInsertErrorsOnce.length > 0) {
        throw h.state.pendingInsertErrorsOnce.shift()!;
      }
      const row = {
        _id: `p${h.state.pending.length + 1}`,
        accountId,
        userId,
        automationId: input.automationId,
        contactId: input.contactId ?? null,
        logId: input.logId ?? null,
        parentStepId: input.parentStepId ?? null,
        branch: input.branch ?? null,
        nextStepPosition: input.nextStepPosition,
        parkedStepId: input.parkedStepId ?? null,
        context: input.context ?? {},
        runAt: input.runAt,
        status: input.status,
        claimedAt: null as Date | null,
        createdAt: new Date(Date.now() + h.state.pending.length),
      };
      h.state.pending.push(row);
      return row;
    },
  ),
  findAndClaimAwaitingReplyExecution: vi.fn(
    async (accountId: string, contactId: string, now: Date) => {
      const candidates = h.state.pending
        .filter(
          (r) =>
            r.accountId === accountId &&
            r.contactId === contactId &&
            r.status === "awaiting_reply" &&
            (r.runAt as Date).getTime() >= now.getTime(),
        )
        .sort(
          (a, b) =>
            (b.createdAt as Date).getTime() - (a.createdAt as Date).getTime(),
        );
      const hit = candidates[0];
      if (!hit) return null;
      hit.status = "running";
      return hit;
    },
  ),
  updatePendingExecutionStatus: vi.fn(
    async (accountId: string, id: string, status: string) => {
      const row = h.state.pending.find(
        (r) => r.accountId === accountId && r._id === id,
      );
      if (row) row.status = status;
    },
  ),
  expireAwaitingReplyExecutions: vi.fn(async (now: Date) => {
    const expired: { accountId: string; logId: string | null }[] = [];
    for (const row of h.state.pending) {
      if (
        row.status === "awaiting_reply" &&
        (row.runAt as Date).getTime() < now.getTime()
      ) {
        row.status = "expired";
        expired.push({
          accountId: row.accountId as string,
          logId: (row.logId as string | null) ?? null,
        });
      }
    }
    return expired;
  }),
  claimPendingExecutionById: vi.fn(async (id: string, now: Date) => {
    const row = h.state.pending.find((r) => r._id === id);
    if (!row || row.status !== "pending") return false;
    row.status = "running";
    row.claimedAt = now;
    return true;
  }),
  requeueStalledPendingExecutions: vi.fn(async (cutoff: Date) => {
    let count = 0;
    for (const row of h.state.pending) {
      if (
        row.status === "running" &&
        row.claimedAt instanceof Date &&
        row.claimedAt.getTime() < cutoff.getTime()
      ) {
        row.status = "pending";
        row.claimedAt = null;
        count++;
      }
    }
    return count;
  }),
}));

vi.mock("@/lib/db/repositories/contact.repo", () => ({
  getContactById: vi.fn(async () => {
    h.state.contactLookupCalls++;
    return h.state.owned;
  }),
  listCustomFields: vi.fn(async () =>
    h.state.ownedCustomField ? [h.state.ownedCustomField] : [],
  ),
  setContactCustomValues: vi.fn(
    async (
      accountId: string,
      contactId: string,
      values: Record<string, string>,
    ) => {
      h.state.customValueCalls.push({ accountId, contactId, values });
    },
  ),
  updateContact: vi.fn(
    async (accountId: string, id: string, patch: Record<string, unknown>) => {
      h.state.updateCalls.push({ accountId, id, patch });
      return { id, ...patch };
    },
  ),
  addContactTagAtomic: vi.fn(async () => true),
  removeContactTagAtomic: vi.fn(async () => true),
}));

vi.mock("@/lib/db/repositories/inbox.repo", () => ({
  getConversationById: vi.fn(async () => {
    h.state.conversationLookupCalls++;
    return h.state.ownedConversation;
  }),
  listConversations: vi.fn(async () =>
    h.state.ownedConversation ? [h.state.ownedConversation] : [],
  ),
  updateConversation: vi.fn(async () => null),
}));

vi.mock("@/lib/db/repositories/pipeline.repo", () => ({
  createDeal: vi.fn(async () => ({})),
}));

vi.mock("@/lib/db/repositories/account.repo", () => ({
  getAccountDefaultCurrency: vi.fn(async () => "USD"),
  listAccountMembers: vi.fn(async () => []),
}));

vi.mock("./meta-send", () => ({
  engineSendText: vi.fn(async () => ({ whatsapp_message_id: "m1" })),
  engineSendTemplate: vi.fn(async () => ({ whatsapp_message_id: "m1" })),
  engineSendInteractive: vi.fn(async () => ({ whatsapp_message_id: "m1" })),
}));

import {
  STALLED_CLAIM_MS,
  claimPendingExecution,
  expireAwaitingReplies,
  requeueStalledExecutions,
  resumeAwaitingReply,
  resumePendingExecution,
  runAutomationsForTrigger,
  triggerMatches,
} from "./engine";
import { engineSendInteractive, engineSendText } from "./meta-send";
import type { Automation, KeywordMatchTriggerConfig } from "@/types";

const ACCOUNT = "acct-1";

beforeEach(() => {
  h.state.owned = null;
  h.state.ownedCustomField = null;
  h.state.ownedConversation = null;
  h.state.automations = [];
  h.state.steps = [];
  h.state.automationListCalls = 0;
  h.state.contactLookupCalls = 0;
  h.state.conversationLookupCalls = 0;
  h.state.updateCalls = [];
  h.state.customValueCalls = [];
  h.state.logInserts = [];
  h.state.logUpdates = [];
  h.state.pending = [];
  h.state.pendingUpdateError = null;
  h.state.pendingInsertError = null;
  h.state.pendingInsertErrorsOnce = [];
  vi.clearAllMocks();
});

describe("runAutomationsForTrigger — tenant isolation", () => {
  it("refuses to dispatch when the contact is not in the account (GHSA-63cv-2c49-m5v3)", async () => {
    h.state.owned = null;
    h.state.automations = [automationWithUpdateStep()];
    h.state.steps = [updateStep()];

    await runAutomationsForTrigger({
      accountId: ACCOUNT,
      triggerType: "new_message_received",
      contactId: "victim-contact-uuid",
      context: { message_text: "manual trigger" },
    });

    expect(h.state.contactLookupCalls).toBe(1);
    expect(h.state.automationListCalls).toBe(0);
    expect(h.state.updateCalls).toHaveLength(0);
  });

  it("proceeds past the guard when the contact belongs to the account", async () => {
    h.state.owned = { id: "c1" };
    h.state.automations = [];

    await runAutomationsForTrigger({
      accountId: ACCOUNT,
      triggerType: "new_message_received",
      contactId: "c1",
      context: {},
    });

    expect(h.state.automationListCalls).toBe(1);
  });

  it("refuses a caller-supplied conversation_id from another account (GHSA-m4fx-g6pr-hrw8)", async () => {
    h.state.owned = { id: "c1" };
    h.state.ownedConversation = null;
    h.state.automations = [automationWithUpdateStep()];
    h.state.steps = [updateStep()];

    await runAutomationsForTrigger({
      accountId: ACCOUNT,
      triggerType: "new_message_received",
      contactId: "c1",
      context: { conversation_id: "victim-conversation-uuid" },
    });

    expect(h.state.conversationLookupCalls).toBe(1);
    expect(h.state.automationListCalls).toBe(0);
    expect(h.state.updateCalls).toHaveLength(0);
  });

  it("proceeds when the conversation belongs to the account", async () => {
    h.state.owned = { id: "c1" };
    h.state.ownedConversation = { id: "conv-1" };
    h.state.automations = [];

    await runAutomationsForTrigger({
      accountId: ACCOUNT,
      triggerType: "new_message_received",
      contactId: "c1",
      context: { conversation_id: "conv-1" },
    });

    expect(h.state.automationListCalls).toBe(1);
  });

  it("scopes the update_contact_field write to the automation's account", async () => {
    h.state.owned = { id: "c1" };
    h.state.automations = [automationWithUpdateStep()];
    h.state.steps = [updateStep()];

    await runAutomationsForTrigger({
      accountId: ACCOUNT,
      triggerType: "new_message_received",
      contactId: "c1",
      context: {},
    });

    expect(h.state.updateCalls).toEqual([
      { accountId: ACCOUNT, id: "c1", patch: { company: "pwned-by-automation" } },
    ]);
  });
});

describe("automation_logs — status is seeded pessimistically (issue #409)", () => {
  it("writes the log row as 'failed' before any step runs", async () => {
    h.state.owned = { id: "c1" };
    h.state.automations = [automationWithUpdateStep()];
    h.state.steps = [updateStep()];

    await runAutomationsForTrigger({
      accountId: ACCOUNT,
      triggerType: "new_message_received",
      contactId: "c1",
      context: {},
    });

    expect(h.state.logInserts).toHaveLength(1);
    expect(h.state.logInserts[0]).toMatchObject({
      status: "failed",
      steps_executed: [],
    });
  });

  it("still promotes the log to 'success' once the steps complete", async () => {
    h.state.owned = { id: "c1" };
    h.state.automations = [automationWithUpdateStep()];
    h.state.steps = [updateStep()];

    await runAutomationsForTrigger({
      accountId: ACCOUNT,
      triggerType: "new_message_received",
      contactId: "c1",
      context: {},
    });

    const withStatus = h.state.logUpdates.filter((u) => "status" in u);
    expect(withStatus.at(-1)).toMatchObject({ status: "success" });
  });
});

describe("update_contact_field — custom fields", () => {
  it("upserts contact_custom_values when the field is account-owned", async () => {
    h.state.owned = { id: "c1" };
    h.state.ownedCustomField = { id: "cf1" };
    h.state.automations = [automationWithUpdateStep()];
    h.state.steps = [customStep("custom:cf1", "Premium")];

    await runAutomationsForTrigger({
      accountId: ACCOUNT,
      triggerType: "new_message_received",
      contactId: "c1",
      context: {},
    });

    expect(h.state.updateCalls).toHaveLength(0);
    expect(h.state.customValueCalls).toEqual([
      { accountId: ACCOUNT, contactId: "c1", values: { cf1: "Premium" } },
    ]);
  });

  it("interpolates {{ vars.* }} into the custom value", async () => {
    h.state.owned = { id: "c1" };
    h.state.ownedCustomField = { id: "cf1" };
    h.state.automations = [automationWithUpdateStep()];
    h.state.steps = [customStep("custom:cf1", "{{ vars.source }}")];

    await runAutomationsForTrigger({
      accountId: ACCOUNT,
      triggerType: "new_message_received",
      contactId: "c1",
      context: { vars: { source: "WhatsApp Ad" } },
    });

    expect(h.state.customValueCalls).toEqual([
      { accountId: ACCOUNT, contactId: "c1", values: { cf1: "WhatsApp Ad" } },
    ]);
  });

  it("refuses to write a custom field from another account", async () => {
    h.state.owned = { id: "c1" };
    h.state.ownedCustomField = null;
    h.state.automations = [automationWithUpdateStep()];
    h.state.steps = [customStep("custom:foreign-cf", "x")];

    await runAutomationsForTrigger({
      accountId: ACCOUNT,
      triggerType: "new_message_received",
      contactId: "c1",
      context: {},
    });

    expect(h.state.customValueCalls).toHaveLength(0);
    expect(h.state.updateCalls).toHaveLength(0);
  });
});

describe("send_webhook — SSRF guard (GHSA-8jqh-598v-rfxc)", () => {
  it("refuses a private / link-local destination and never calls fetch", async () => {
    const fetchSpy = vi.fn(async () => ({ ok: true, status: 200 }));
    vi.stubGlobal("fetch", fetchSpy);

    h.state.owned = { id: "c1" };
    h.state.automations = [automationWithUpdateStep()];
    h.state.steps = [webhookStep("http://169.254.169.254/latest/meta-data/")];

    await runAutomationsForTrigger({
      accountId: ACCOUNT,
      triggerType: "new_message_received",
      contactId: "c1",
      context: {},
    });

    expect(h.state.automationListCalls).toBe(1);
    expect(fetchSpy).not.toHaveBeenCalled();

    vi.unstubAllGlobals();
  });
});

function webhookStep(url: string) {
  return {
    id: "s1",
    automation_id: "a1",
    step_type: "send_webhook",
    position: 0,
    parent_step_id: null,
    branch: null,
    step_config: { url, headers: { "Metadata-Flavor": "Google" }, body_template: "{}" },
  };
}

function automationWithUpdateStep() {
  return {
    id: "a1",
    account_id: ACCOUNT,
    user_id: "u1",
    trigger_type: "new_message_received",
    trigger_config: {},
    is_active: true,
  };
}

function updateStep() {
  return {
    id: "s1",
    automation_id: "a1",
    step_type: "update_contact_field",
    position: 0,
    parent_step_id: null,
    branch: null,
    step_config: { field: "company", value: "pwned-by-automation" },
  };
}

function customStep(field: string, value: string) {
  return {
    id: "s1",
    automation_id: "a1",
    step_type: "update_contact_field",
    position: 0,
    parent_step_id: null,
    branch: null,
    step_config: { field, value },
  };
}

describe("triggerMatches — interactive_reply", () => {
  function automation(reply_ids: string[]): Automation {
    return {
      id: "a1",
      account_id: ACCOUNT,
      user_id: "u1",
      name: "menu step",
      trigger_type: "interactive_reply",
      trigger_config: { reply_ids },
      is_active: true,
      execution_count: 0,
      created_at: "",
      updated_at: "",
    };
  }

  it("matches when the tapped id is in reply_ids (exact)", () => {
    expect(
      triggerMatches(automation(["yes", "no"]), { interactive_reply_id: "yes" }),
    ).toBe(true);
  });

  it("does not match a different id", () => {
    expect(
      triggerMatches(automation(["yes"]), { interactive_reply_id: "maybe" }),
    ).toBe(false);
  });

  it("does not match on a substring (exact only)", () => {
    expect(
      triggerMatches(automation(["yes"]), { interactive_reply_id: "yes_please" }),
    ).toBe(false);
  });

  it("does not match when no reply id is present or config is empty", () => {
    expect(triggerMatches(automation(["yes"]), {})).toBe(false);
    expect(triggerMatches(automation([]), { interactive_reply_id: "yes" })).toBe(false);
  });
});

describe("triggerMatches — tag_added", () => {
  function automation(tagId?: string): Automation {
    return {
      id: "a1",
      account_id: ACCOUNT,
      user_id: "u1",
      name: "tag follow-up",
      trigger_type: "tag_added",
      trigger_config: tagId ? { tag_id: tagId } : {},
      is_active: true,
      execution_count: 0,
      created_at: "",
      updated_at: "",
    };
  }

  it("matches only the exact tag id", () => {
    expect(triggerMatches(automation("tag-a"), { tag_id: "tag-a" })).toBe(true);
    expect(triggerMatches(automation("tag-a"), { tag_id: "tag-ab" })).toBe(false);
  });

  it("fails closed when the config or event tag is missing", () => {
    expect(triggerMatches(automation(), { tag_id: "tag-a" })).toBe(false);
    expect(triggerMatches(automation("tag-a"), {})).toBe(false);
    expect(triggerMatches(automation("tag-a"), undefined)).toBe(false);
  });
});

describe("tag_added — conversation policy", () => {
  it("records a clear failed step when the contact has no conversation", async () => {
    h.state.owned = { id: "c1" };
    h.state.ownedConversation = null;
    h.state.automations = [{
      id: "a1",
      account_id: ACCOUNT,
      user_id: "u1",
      name: "tag outreach",
      trigger_type: "tag_added",
      trigger_config: { tag_id: "tag-a" },
      is_active: true,
    }];
    h.state.steps = [{
      id: "s1",
      automation_id: "a1",
      step_type: "send_message",
      position: 0,
      parent_step_id: null,
      branch: null,
      step_config: { text: "Hello" },
    }];

    await runAutomationsForTrigger({
      accountId: ACCOUNT,
      triggerType: "tag_added",
      contactId: "c1",
      context: { tag_id: "tag-a" },
    });

    expect(h.state.logUpdates).toContainEqual(expect.objectContaining({
      status: "failed",
      error_message: "tag_added automation cannot send: contact has no existing conversation",
    }));
  });
});

describe("triggerMatches — keyword_match", () => {
  function automation(
    cfg: Partial<KeywordMatchTriggerConfig> & { keywords: string[] },
  ): Automation {
    return {
      id: "a1",
      account_id: ACCOUNT,
      user_id: "u1",
      name: "kw",
      trigger_type: "keyword_match",
      trigger_config: { match_type: "contains", ...cfg },
      is_active: true,
    } as unknown as Automation;
  }

  const on = (a: Automation, text: string) =>
    triggerMatches(a, { message_text: text });

  it("keeps `contains` as a raw substring test", () => {
    expect(on(automation({ keywords: ["k"] }), "thanks")).toBe(true);
    expect(on(automation({ keywords: ["cat"] }), "category")).toBe(true);
  });

  it("`word` matches only standalone words", () => {
    const a = automation({ keywords: ["k"], match_type: "word" });
    expect(on(a, "thanks")).toBe(false);
    expect(on(a, "k")).toBe(true);
    expect(on(a, "press k to continue")).toBe(true);
    expect(on(a, "press K!")).toBe(true);
  });

  it("`word` respects punctuation and line edges around the keyword", () => {
    const a = automation({ keywords: ["hi"], match_type: "word" });
    expect(on(a, "hi")).toBe(true);
    expect(on(a, "hi!")).toBe(true);
    expect(on(a, "(hi)")).toBe(true);
    expect(on(a, "say hi.")).toBe(true);
    expect(on(a, "this")).toBe(false);
    expect(on(a, "hiya")).toBe(false);
  });

  it("`word` handles a keyword that itself carries punctuation", () => {
    const a = automation({ keywords: ["hi!"], match_type: "word" });
    expect(on(a, "say hi!")).toBe(true);
    expect(on(a, "hi! there")).toBe(true);
  });

  it("`word` treats regex metacharacters in a keyword as literal", () => {
    const a = automation({ keywords: ["c++ (beginner)"], match_type: "word" });
    expect(on(a, "I want the c++ (beginner) course")).toBe(true);
    expect(on(a, "I want the cxx beginner course")).toBe(false);
    expect(() => on(automation({ keywords: ["("], match_type: "word" }), "(")).not.toThrow();
  });

  it("`word` is case-insensitive unless case_sensitive is set", () => {
    expect(on(automation({ keywords: ["Hi"], match_type: "word" }), "hi")).toBe(true);
    expect(
      on(
        automation({ keywords: ["Hi"], match_type: "word", case_sensitive: true }),
        "hi",
      ),
    ).toBe(false);
    expect(
      on(
        automation({ keywords: ["Hi"], match_type: "word", case_sensitive: true }),
        "Hi",
      ),
    ).toBe(true);
  });

  it("`word` finds a space-delimited keyword in a non-Latin script", () => {
    const a = automation({ keywords: ["안녕"], match_type: "word" });
    expect(on(a, "안녕")).toBe(true);
    expect(on(a, "저기 안녕 하세요")).toBe(true);
    expect(on(a, "안녕하세요")).toBe(false);
  });

  it("`exact` still requires the whole message to be the keyword", () => {
    const a = automation({ keywords: ["hi"], match_type: "exact" });
    expect(on(a, "hi")).toBe(true);
    expect(on(a, "hi there")).toBe(false);
  });

  it("ignores empty keywords and empty messages in `word` mode", () => {
    expect(on(automation({ keywords: [""], match_type: "word" }), "anything")).toBe(false);
    expect(on(automation({ keywords: ["hi"], match_type: "word" }), "")).toBe(false);
  });
});

describe("wait_for_reply", () => {
  function menuAutomation(overrides: Record<string, unknown> = {}) {
    return {
      id: "a1",
      account_id: ACCOUNT,
      user_id: "u1",
      trigger_type: "new_message_received",
      trigger_config: {},
      is_active: true,
      ...overrides,
    };
  }

  function step(
    id: string,
    step_type: string,
    position: number,
    step_config: Record<string, unknown>,
    parent?: { id: string; branch: "yes" | "no" },
  ) {
    return {
      id,
      automation_id: "a1",
      step_type,
      position,
      parent_step_id: parent?.id ?? null,
      branch: parent?.branch ?? null,
      step_config,
    };
  }

  const buttons = (wait: boolean) => ({
    kind: "buttons",
    body: "Which service?",
    buttons: [
      { id: "web", title: "Website" },
      { id: "mkt", title: "Marketing" },
    ],
    ...(wait ? { wait_for_reply: true } : {}),
  });
  const say = (text: string) => ({ text });
  const contains = (value: string) => ({
    subject: "message_content",
    operand: "contains",
    value,
  });

  function userMenu(wait = true) {
    return [
      step("btn", "send_buttons", 0, buttons(wait)),
      step("cond", "condition", 1, contains("Website")),
      step("yes1", "send_message", 0, say("crm.stelltech.ai"), { id: "cond", branch: "yes" }),
      step("no1", "send_message", 0, say("Other options"), { id: "cond", branch: "no" }),
      step("after", "send_message", 2, say("Thanks for contacting")),
    ];
  }

  const sentTexts = () =>
    vi.mocked(engineSendText).mock.calls.map(([a]) => (a as { text: string }).text);

  async function trigger(text: string) {
    await runAutomationsForTrigger({
      accountId: ACCOUNT,
      triggerType: "new_message_received",
      contactId: "c1",
      context: { message_text: text, conversation_id: "conv1" },
    });
  }

  function reply(text: string, interactive_reply_id?: string) {
    return resumeAwaitingReply({
      accountId: ACCOUNT,
      contactId: "c1",
      context: { message_text: text, conversation_id: "conv1", interactive_reply_id },
    });
  }

  beforeEach(() => {
    h.state.owned = { id: "c1" };
    h.state.ownedConversation = { id: "conv1" };
    h.state.automations = [menuAutomation()];
  });

  it("parks after the buttons instead of evaluating the condition on the trigger text", async () => {
    h.state.steps = userMenu();

    await trigger("Hii");

    expect(engineSendInteractive).toHaveBeenCalledTimes(1);
    expect(engineSendText).not.toHaveBeenCalled();
    expect(h.state.pending).toHaveLength(1);
    const parked = h.state.pending[0];
    expect(parked).toMatchObject({
      status: "awaiting_reply",
      accountId: ACCOUNT,
      contactId: "c1",
      parentStepId: null,
      branch: null,
      nextStepPosition: 1,
    });
    const deadline = (parked.runAt as Date).getTime() - Date.now();
    expect(deadline).toBeGreaterThan(23.9 * 3_600_000);
    expect(deadline).toBeLessThanOrEqual(24 * 3_600_000);
    expect(h.state.logUpdates.at(-1)).toMatchObject({ status: "partial" });
  });

  it("resumes with the tapped button, so the condition takes the YES branch", async () => {
    h.state.steps = userMenu();
    await trigger("Hii");

    const consumed = await reply("Website", "web");

    expect(consumed).toBe(true);
    expect(sentTexts()).toEqual(["crm.stelltech.ai", "Thanks for contacting"]);
    expect(h.state.pending[0].status).toBe("done");
    expect(h.state.logUpdates.at(-1)).toMatchObject({ status: "success" });
  });

  it("routes a non-matching reply down the NO branch", async () => {
    h.state.steps = userMenu();
    await trigger("Hii");

    await reply("Marketing", "mkt");

    expect(sentTexts()).toEqual(["Other options", "Thanks for contacting"]);
  });

  it("hands the reply to steps after the wait as {{ message.text }}", async () => {
    h.state.steps = [
      step("btn", "send_buttons", 0, buttons(true)),
      step("echo", "send_message", 1, say("You picked {{ message.text }}")),
    ];
    await trigger("Hii");

    await reply("Website", "web");

    expect(sentTexts()).toEqual(["You picked Website"]);
  });

  it("stops the enclosing scopes when a branch parks, then climbs back out on resume", async () => {
    h.state.steps = [
      step("hii", "condition", 0, contains("Hii")),
      step("btn", "send_buttons", 0, buttons(true), { id: "hii", branch: "yes" }),
      step("inBranch", "send_message", 1, say("in branch"), { id: "hii", branch: "yes" }),
      step("atRoot", "send_message", 1, say("at root")),
    ];

    await trigger("Hii");
    expect(engineSendText).not.toHaveBeenCalled();
    expect(h.state.pending[0]).toMatchObject({
      parentStepId: "hii",
      branch: "yes",
      nextStepPosition: 1,
    });

    await reply("anything");

    expect(sentTexts()).toEqual(["in branch", "at root"]);
    expect(h.state.logUpdates.at(-1)).toMatchObject({ status: "success" });
  });

  describe("condition branch outcomes reach the root scope", () => {
    const statuses = () =>
      h.state.logUpdates.filter((u) => "status" in u).map((u) => u.status);

    function branchThenRoot() {
      return [
        step("hii", "condition", 0, contains("Hii")),
        step("inBranch", "send_message", 0, say("in branch"), { id: "hii", branch: "yes" }),
        step("atRoot", "send_message", 1, say("at root")),
      ];
    }

    it("stops the run and fails the log when a branch step fails", async () => {
      h.state.steps = branchThenRoot();
      vi.mocked(engineSendText).mockRejectedValueOnce(new Error("meta down"));

      await trigger("Hii");

      expect(sentTexts()).toEqual(["in branch"]);
      expect(statuses().at(-1)).toBe("failed");
      expect(statuses()).not.toContain("success");
      expect(h.state.logUpdates).toContainEqual(
        expect.objectContaining({ error_message: "meta down" }),
      );
    });

    it("fails through every enclosing branch when a nested branch step fails", async () => {
      h.state.steps = [
        step("outer", "condition", 0, contains("Hii")),
        step("inner", "condition", 0, contains("Hii"), { id: "outer", branch: "yes" }),
        step("deep", "send_message", 0, say("deep"), { id: "inner", branch: "yes" }),
        step("afterInner", "send_message", 1, say("after inner"), { id: "outer", branch: "yes" }),
        step("atRoot", "send_message", 1, say("at root")),
      ];
      vi.mocked(engineSendText).mockRejectedValueOnce(new Error("meta down"));

      await trigger("Hii");

      expect(sentTexts()).toEqual(["deep"]);
      expect(statuses().at(-1)).toBe("failed");
      expect(statuses()).not.toContain("success");
    });

    it("leaves the log partial when a branch parks for a reply", async () => {
      h.state.steps = [
        step("hii", "condition", 0, contains("Hii")),
        step("btn", "send_buttons", 0, buttons(true), { id: "hii", branch: "yes" }),
        step("atRoot", "send_message", 1, say("at root")),
      ];

      await trigger("Hii");

      expect(engineSendText).not.toHaveBeenCalled();
      expect(statuses()).toEqual(["partial"]);
    });

    it("fails the log when a branch step fails after resuming from a reply", async () => {
      h.state.steps = [
        step("hii", "condition", 0, contains("Hii")),
        step("btn", "send_buttons", 0, buttons(true), { id: "hii", branch: "yes" }),
        step("inBranch", "send_message", 1, say("in branch"), { id: "hii", branch: "yes" }),
        step("atRoot", "send_message", 1, say("at root")),
      ];
      await trigger("Hii");
      vi.mocked(engineSendText).mockRejectedValueOnce(new Error("meta down"));

      await reply("anything");

      expect(sentTexts()).toEqual(["in branch"]);
      expect(statuses().at(-1)).toBe("failed");
    });

    it("still runs the steps after a condition when its branch succeeds", async () => {
      h.state.steps = branchThenRoot();

      await trigger("Hii");

      expect(sentTexts()).toEqual(["in branch", "at root"]);
      expect(statuses()).toEqual(["success"]);
    });
  });

  it("does not resume a run whose 24h deadline has passed", async () => {
    h.state.steps = userMenu();
    await trigger("Hii");
    h.state.pending[0].runAt = new Date(Date.now() - 1000);

    const consumed = await reply("Website", "web");

    expect(consumed).toBe(false);
    expect(engineSendText).not.toHaveBeenCalled();
    expect(h.state.pending[0].status).toBe("awaiting_reply");
  });

  it("supersedes an older waiting run for the same contact", async () => {
    h.state.steps = userMenu();
    await trigger("Hii");
    await trigger("Hii");

    expect(h.state.pending.map((r) => r.status)).toEqual(["superseded", "awaiting_reply"]);
  });

  it("fails the run instead of parking when there is no contact (issue #642)", async () => {
    h.state.automations = [menuAutomation({ trigger_type: "time_based" })];
    h.state.steps = userMenu();

    await runAutomationsForTrigger({
      accountId: ACCOUNT,
      triggerType: "time_based",
      contactId: null,
      context: { conversation_id: "conv1" },
    });

    expect(engineSendInteractive).not.toHaveBeenCalled();
    expect(engineSendText).not.toHaveBeenCalled();
    expect(h.state.pending).toHaveLength(0);
    expect(h.state.logUpdates.at(-1)).toMatchObject({
      status: "failed",
      error_message: "send_buttons needs a contact",
    });
  });

  it("fails the run when superseding the older wait errors (issue #642)", async () => {
    h.state.steps = userMenu();
    h.state.pendingUpdateError = new Error("db down");

    await trigger("Hii");

    expect(h.state.pending).toHaveLength(0);
    expect(engineSendText).not.toHaveBeenCalled();
    expect(h.state.logUpdates.at(-1)).toMatchObject({
      status: "failed",
      error_message: "could not park for reply: db down",
    });
  });

  it("releases the message when the automation was paused while waiting", async () => {
    h.state.steps = userMenu();
    await trigger("Hii");
    h.state.automations = [menuAutomation({ is_active: false })];

    const consumed = await reply("Website", "web");

    expect(consumed).toBe(false);
    expect(engineSendText).not.toHaveBeenCalled();
    expect(h.state.pending[0].status).toBe("expired");
  });

  it("re-verifies the reply's conversation before sending (GHSA-m4fx-g6pr-hrw8)", async () => {
    h.state.steps = userMenu();
    await trigger("Hii");
    h.state.ownedConversation = null;

    await reply("Website", "web");

    expect(engineSendText).not.toHaveBeenCalled();
    expect(h.state.logUpdates).toContainEqual(
      expect.objectContaining({ error_message: "conversation does not belong to this account" }),
    );
  });

  it("returns false when nothing is waiting for the contact", async () => {
    expect(await reply("hello")).toBe(false);
  });

  it("without the checkbox, keeps today's single-pass behaviour", async () => {
    h.state.steps = userMenu(false);

    await trigger("Hii");

    expect(h.state.pending).toHaveLength(0);
    expect(sentTexts()).toEqual(["Other options", "Thanks for contacting"]);
  });

  it("expires lapsed waits and explains why on the log", async () => {
    h.state.steps = userMenu();
    await trigger("Hii");
    h.state.pending[0].runAt = new Date(Date.now() - 1000);

    const expired = await expireAwaitingReplies();

    expect(expired).toBe(1);
    expect(h.state.pending[0].status).toBe("expired");
    expect(h.state.logUpdates.at(-1)).toEqual({ error_message: "no reply within 24h" });
  });

  describe("integrity of parked runs", () => {
    const wait = { amount: 1, unit: "hours" };

    function resumeDue(index = 0) {
      const row = h.state.pending[index];
      return resumePendingExecution({
        id: row._id as string,
        automation_id: row.automationId as string,
        account_id: ACCOUNT,
        user_id: "u1",
        contact_id: (row.contactId as string | null) ?? null,
        log_id: (row.logId as string | null) ?? null,
        parent_step_id: (row.parentStepId as string | null) ?? null,
        branch: (row.branch as "yes" | "no" | null) ?? null,
        next_step_position: row.nextStepPosition as number,
        parked_step_id: (row.parkedStepId as string | null) ?? null,
        context: (row.context as Record<string, unknown>) ?? {},
      });
    }

    function waitInBranch() {
      return [
        step("first", "send_message", 0, say("first")),
        step("hii", "condition", 1, contains("Hii")),
        step("wait", "wait", 0, wait, { id: "hii", branch: "yes" }),
        step("afterWait", "send_message", 1, say("after wait"), { id: "hii", branch: "yes" }),
      ];
    }

    it("records which step parked the run", async () => {
      h.state.steps = waitInBranch();
      await trigger("Hii");

      expect(h.state.pending[0]).toMatchObject({
        status: "pending",
        parkedStepId: "wait",
        parentStepId: "hii",
        branch: "yes",
      });
    });

    it("expires a time wait when the automation was paused", async () => {
      h.state.steps = waitInBranch();
      await trigger("Hii");
      vi.mocked(engineSendText).mockClear();
      h.state.automations = [menuAutomation({ is_active: false })];

      await resumeDue();

      expect(engineSendText).not.toHaveBeenCalled();
      expect(h.state.pending[0].status).toBe("expired");
      expect(h.state.logUpdates.at(-1)).toEqual({
        error_message: "automation paused while waiting",
      });
    });

    it("expires a time wait whose step was removed, instead of re-running root steps", async () => {
      h.state.steps = waitInBranch();
      await trigger("Hii");
      vi.mocked(engineSendText).mockClear();
      h.state.steps = h.state.steps.filter((s) => s.id === "first");

      await resumeDue();

      expect(engineSendText).not.toHaveBeenCalled();
      expect(h.state.pending[0].status).toBe("expired");
      expect(h.state.logUpdates.at(-1)).toEqual({
        error_message: "the step this run was waiting at was removed or moved out of its branch",
      });
    });

    it("expires a legacy branch row whose parent pointer was nulled", async () => {
      h.state.steps = waitInBranch();
      await trigger("Hii");
      vi.mocked(engineSendText).mockClear();
      Object.assign(h.state.pending[0], { parkedStepId: null, parentStepId: null });

      await resumeDue();

      expect(engineSendText).not.toHaveBeenCalled();
      expect(h.state.pending[0].status).toBe("expired");
    });

    it("resumes after the parked step's current position when steps were reordered", async () => {
      h.state.steps = waitInBranch();
      await trigger("Hii");
      vi.mocked(engineSendText).mockClear();
      h.state.steps = [
        step("first", "send_message", 0, say("first")),
        step("hii", "condition", 1, contains("Hii")),
        step("inserted", "send_message", 0, say("inserted before"), { id: "hii", branch: "yes" }),
        step("wait", "wait", 1, wait, { id: "hii", branch: "yes" }),
        step("afterWait", "send_message", 2, say("after wait"), { id: "hii", branch: "yes" }),
      ];

      await resumeDue();

      expect(sentTexts()).toEqual(["after wait"]);
      expect(h.state.pending[0].status).toBe("done");
    });

    it("releases a reply whose waiting step was removed", async () => {
      h.state.steps = userMenu();
      await trigger("Hii");
      h.state.steps = h.state.steps.filter((s) => s.id !== "btn");

      const consumed = await reply("Website", "web");

      expect(consumed).toBe(false);
      expect(engineSendText).not.toHaveBeenCalled();
      expect(h.state.pending[0].status).toBe("expired");
    });

    it("fails the log when the time wait cannot be scheduled", async () => {
      h.state.steps = waitInBranch();
      h.state.pendingInsertError = new Error("db down");

      await trigger("Hii");

      expect(sentTexts()).toEqual(["first"]);
      const statuses = h.state.logUpdates.filter((u) => "status" in u).map((u) => u.status);
      expect(statuses.at(-1)).toBe("failed");
      expect(h.state.logUpdates).toContainEqual(
        expect.objectContaining({ error_message: "could not schedule the wait: db down" }),
      );
    });

    it("keeps one pending time wait per contact and step, timed from the latest trigger (issue #772)", async () => {
      h.state.steps = waitInBranch();
      await trigger("Hii");
      await trigger("Hii");

      expect(h.state.pending.map((r) => r.status)).toEqual(["superseded", "pending"]);
      expect(h.state.pending[0].logId).not.toBe(h.state.pending[1].logId);
      expect(h.state.logUpdates).toContainEqual({
        error_message: "superseded by a newer run of this automation for the same contact",
      });
      expect(await claimPendingExecution("p1")).toBe(false);
    });

    it("keeps separate time waits for different contacts", async () => {
      h.state.steps = waitInBranch();
      await trigger("Hii");
      await runAutomationsForTrigger({
        accountId: ACCOUNT,
        triggerType: "new_message_received",
        contactId: "c2",
        context: { message_text: "Hii", conversation_id: "conv1" },
      });

      expect(h.state.pending.map((r) => [r.contactId, r.status])).toEqual([
        ["c1", "pending"],
        ["c2", "pending"],
      ]);
    });

    it("retries once when a concurrent run parked the same wait first", async () => {
      h.state.steps = waitInBranch();
      h.state.pendingInsertErrorsOnce = [new AccountConflictError("duplicate key")];

      await trigger("Hii");

      expect(h.state.pending.map((r) => r.status)).toEqual(["pending"]);
      const statuses = h.state.logUpdates.filter((u) => "status" in u).map((u) => u.status);
      expect(statuses).not.toContain("failed");
    });

    it("fails the log when the wait keeps colliding", async () => {
      h.state.steps = waitInBranch();
      h.state.pendingInsertErrorsOnce = [
        new AccountConflictError("duplicate key"),
        new AccountConflictError("duplicate key"),
      ];

      await trigger("Hii");

      expect(h.state.pending).toHaveLength(0);
      expect(h.state.logUpdates).toContainEqual(
        expect.objectContaining({ error_message: "could not schedule the wait: duplicate key" }),
      );
    });

    it("stamps claimedAt when claiming and requeues claims older than the stall window", async () => {
      h.state.steps = waitInBranch();
      await trigger("Hii");
      const claimTime = new Date("2026-10-16T10:00:00Z");

      expect(await claimPendingExecution("p1", claimTime)).toBe(true);
      expect(await claimPendingExecution("p1", claimTime)).toBe(false);
      expect(h.state.pending[0]).toMatchObject({
        status: "running",
        claimedAt: claimTime,
      });

      const early = new Date(claimTime.getTime() + STALLED_CLAIM_MS - 1000);
      expect(await requeueStalledExecutions(early)).toBe(0);
      expect(h.state.pending[0].status).toBe("running");

      const late = new Date(claimTime.getTime() + STALLED_CLAIM_MS + 1000);
      expect(await requeueStalledExecutions(late)).toBe(1);
      expect(h.state.pending[0]).toMatchObject({ status: "pending", claimedAt: null });
    });

    it("never requeues a reply run claimed by the webhook", async () => {
      h.state.pending.push({ _id: "r1", status: "running", claimedAt: null });

      expect(await requeueStalledExecutions(new Date(Date.now() + 2 * STALLED_CLAIM_MS))).toBe(0);
      expect(h.state.pending[0].status).toBe("running");
    });
  });

  describe("condition values", () => {
    it("treats an empty message_content value as no match", async () => {
      h.state.steps = [
        step("cond", "condition", 0, contains("")),
        step("yes1", "send_message", 0, say("yes"), { id: "cond", branch: "yes" }),
        step("no1", "send_message", 0, say("no"), { id: "cond", branch: "no" }),
      ];

      await trigger("anything");

      expect(sentTexts()).toEqual(["no"]);
    });

    it("evaluates time_of_day in the condition's time zone", async () => {
      vi.useFakeTimers({ toFake: ["Date"] });
      vi.setSystemTime(new Date("2026-10-16T16:30:00Z"));
      try {
        const window = (timezone?: string) => ({
          subject: "time_of_day",
          operand: "18:00-09:00",
          ...(timezone ? { timezone } : {}),
        });
        const branchSteps = (cfg: Record<string, unknown>) => [
          step("cond", "condition", 0, cfg),
          step("yes1", "send_message", 0, say("closed"), { id: "cond", branch: "yes" }),
          step("no1", "send_message", 0, say("open"), { id: "cond", branch: "no" }),
        ];

        h.state.steps = branchSteps(window("Europe/Vilnius"));
        await trigger("hi");
        h.state.steps = branchSteps(window());
        await trigger("hi");

        expect(sentTexts()).toEqual(["closed", "open"]);
      } finally {
        vi.useRealTimers();
      }
    });
  });
});
