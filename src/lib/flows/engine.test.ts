import { beforeEach, describe, it, expect, vi } from "vitest";

const h = vi.hoisted(() => ({
  activeRuns: [] as Record<string, unknown>[],
  flows: [] as Record<string, unknown>[],
  events: [] as Record<string, unknown>[],
  runUpdates: [] as Record<string, unknown>[],
  sendButtons: vi.fn<
    (
      args: Parameters<typeof engineSendInteractiveButtons>[0],
    ) => Promise<{ whatsapp_message_id: string }>
  >(async () => ({ whatsapp_message_id: "wamid.3" })),
  sendList: vi.fn<
    (
      args: Parameters<typeof engineSendInteractiveList>[0],
    ) => Promise<{ whatsapp_message_id: string }>
  >(async () => ({ whatsapp_message_id: "wamid.4" })),
}));

vi.mock("@/lib/db/repositories/flow.repo", () => ({
  getActiveFlowRunForContact: vi.fn(async () =>
    h.activeRuns.find((r) => r.status === "active") ?? null,
  ),
  getFlowById: vi.fn(async (_acc: string, id: string) =>
    h.flows.find((f) => f.id === id) ?? null,
  ),
  listActiveFlows: vi.fn(async () =>
    h.flows.filter((f) => f.status === "active"),
  ),
  hasFlowRunReplyEvent: vi.fn(async () => false),
  createFlowRun: vi.fn(async () => ({})),
  incrementFlowExecutionCount: vi.fn(async () => {}),
  appendFlowRunEvent: vi.fn(
    async (
      _acc: string,
      flowRunId: string,
      input: { eventType: string; nodeKey?: string | null; payload?: Record<string, unknown> },
    ) => {
      h.events.push({
        flow_run_id: flowRunId,
        event_type: input.eventType,
        node_key: input.nodeKey ?? null,
        payload: input.payload ?? {},
      });
      return {};
    },
  ),
  advanceFlowRunOptimistic: vi.fn(
    async (
      _acc: string,
      runId: string,
      expectedSeq: number,
      patch: Record<string, unknown>,
    ) => {
      const run = h.activeRuns.find((r) => r._id === runId);
      if (!run || run.transitionSeq !== expectedSeq) return null;
      Object.assign(run, patch, { transitionSeq: expectedSeq + 1 });
      h.runUpdates.push({ ...patch });
      return { ...run };
    },
  ),
  claimFlowRunFallbackTransition: vi.fn(
    async (
      _acc: string,
      runId: string,
      fromKey: string,
      expectedSeq: number,
      patch: Record<string, unknown>,
    ) => {
      const run = h.activeRuns.find((r) => r._id === runId);
      if (
        !run ||
        run.status !== "active" ||
        run.currentNodeKey !== fromKey ||
        run.transitionSeq !== expectedSeq
      ) {
        return false;
      }
      Object.assign(run, patch, { transitionSeq: expectedSeq + 1 });
      h.runUpdates.push({ ...patch });
      return true;
    },
  ),
  endFlowRun: vi.fn(
    async (_acc: string, runId: string, status: string, endReason: string) => {
      const run = h.activeRuns.find((r) => r._id === runId);
      if (run && run.status === "active") {
        run.status = status;
        run.endReason = endReason;
        h.runUpdates.push({ status, endReason });
      }
    },
  ),
  markFlowRunTimedOut: vi.fn(async () => true),
  setFlowRunLastPromptMessageId: vi.fn(async () => {}),
  updateFlowRunCurrentNodeKey: vi.fn(
    async (_acc: string, runId: string, oldKey: string | null, newKey: string) => {
      const run = h.activeRuns.find((r) => r._id === runId);
      if (!run || run.status !== "active" || run.currentNodeKey !== oldKey) {
        return false;
      }
      run.currentNodeKey = newKey;
      h.runUpdates.push({ current_node_key: newKey });
      return true;
    },
  ),
}));

vi.mock("@/lib/db/repositories/inbox.repo", () => ({
  getMessageByWamid: vi.fn(async () => null),
  updateConversation: vi.fn(async () => null),
}));

vi.mock("@/lib/db/repositories/contact.repo", () => ({
  addContactTagAtomic: vi.fn(async () => true),
  getContactById: vi.fn(async () => null),
  removeContactTagAtomic: vi.fn(async () => true),
}));

vi.mock("@/lib/automations/engine", () => ({
  runAutomationsForTrigger: vi.fn(async () => {}),
}));

vi.mock("./meta-send", () => ({
  engineSendText: vi.fn(async () => ({ whatsapp_message_id: "wamid.1" })),
  engineSendMedia: vi.fn(async () => ({ whatsapp_message_id: "wamid.2" })),
  engineSendInteractiveButtons: h.sendButtons,
  engineSendInteractiveList: h.sendList,
}));

import {
  dispatchInboundToFlows,
  matchReplyId,
  matchesKeywordTrigger,
  isAutoAdvancing,
  isSuspending,
  isTerminal,
  evaluateConditionPredicate,
} from "./engine";
import type {
  engineSendInteractiveButtons,
  engineSendInteractiveList,
} from "./meta-send";
import type { ParsedInbound } from "./types";

describe("matchReplyId", () => {
  it("returns null for nodes without options", () => {
    expect(
      matchReplyId({ node_type: "start", config: { next_node_key: "x" } }, "y"),
    ).toBeNull();
    expect(
      matchReplyId({ node_type: "send_message", config: {} }, "y"),
    ).toBeNull();
    expect(matchReplyId({ node_type: "end", config: {} }, "y")).toBeNull();
  });

  it("matches the buttons array on a send_buttons node", () => {
    const node = {
      node_type: "send_buttons",
      config: {
        text: "Pick one",
        buttons: [
          { reply_id: "yes", title: "Yes", next_node_key: "confirmed" },
          { reply_id: "no", title: "No", next_node_key: "declined" },
        ],
      },
    };
    expect(matchReplyId(node, "yes")).toBe("confirmed");
    expect(matchReplyId(node, "no")).toBe("declined");
  });

  it("returns null when no button reply_id matches", () => {
    const node = {
      node_type: "send_buttons",
      config: {
        text: "Pick",
        buttons: [
          { reply_id: "a", title: "A", next_node_key: "to_a" },
          { reply_id: "b", title: "B", next_node_key: "to_b" },
        ],
      },
    };
    expect(matchReplyId(node, "c")).toBeNull();
    expect(matchReplyId(node, "")).toBeNull();
  });

  it("searches across all sections in a send_list node", () => {
    const node = {
      node_type: "send_list",
      config: {
        text: "Pick an order",
        button_label: "View",
        sections: [
          {
            title: "Recent",
            rows: [
              { reply_id: "o1", title: "Order 1", next_node_key: "ord_1" },
            ],
          },
          {
            title: "Older",
            rows: [
              { reply_id: "o2", title: "Order 2", next_node_key: "ord_2" },
              { reply_id: "o3", title: "Order 3", next_node_key: "ord_3" },
            ],
          },
        ],
      },
    };
    expect(matchReplyId(node, "o1")).toBe("ord_1");
    expect(matchReplyId(node, "o2")).toBe("ord_2");
    expect(matchReplyId(node, "o3")).toBe("ord_3");
    expect(matchReplyId(node, "o99")).toBeNull();
  });

  it("returns null when send_list has no sections / empty sections", () => {
    expect(
      matchReplyId(
        { node_type: "send_list", config: { text: "x", sections: [] } },
        "x",
      ),
    ).toBeNull();
    expect(
      matchReplyId(
        {
          node_type: "send_list",
          config: { text: "x", sections: [{ rows: [] }] },
        },
        "x",
      ),
    ).toBeNull();
  });
});

describe("matchesKeywordTrigger", () => {
  it("returns false for empty text", () => {
    expect(matchesKeywordTrigger("", { keywords: ["hi"] })).toBe(false);
  });

  it("returns false when keywords array is empty", () => {
    expect(matchesKeywordTrigger("anything", { keywords: [] })).toBe(false);
  });

  it("default match_type='contains' does case-insensitive substring", () => {
    const cfg = { keywords: ["support"] };
    expect(matchesKeywordTrigger("I need SUPPORT please", cfg)).toBe(true);
    expect(matchesKeywordTrigger("Support is great", cfg)).toBe(true);
    expect(matchesKeywordTrigger("Help me", cfg)).toBe(false);
  });

  it("match_type='exact' compares the whole string case-insensitively", () => {
    const cfg = { keywords: ["help"], match_type: "exact" as const };
    expect(matchesKeywordTrigger("help", cfg)).toBe(true);
    expect(matchesKeywordTrigger("HELP", cfg)).toBe(true);
    expect(matchesKeywordTrigger("help me", cfg)).toBe(false);
  });

  it("case_sensitive=true preserves case", () => {
    const cfg = { keywords: ["Support"], case_sensitive: true };
    expect(matchesKeywordTrigger("I need Support", cfg)).toBe(true);
    expect(matchesKeywordTrigger("I need support", cfg)).toBe(false);
  });

  it("matches any one of multiple keywords", () => {
    const cfg = { keywords: ["help", "support", "issue"] };
    expect(matchesKeywordTrigger("I have an issue", cfg)).toBe(true);
    expect(matchesKeywordTrigger("I need Help!", cfg)).toBe(true);
    expect(matchesKeywordTrigger("nothing to see here", cfg)).toBe(false);
  });

  it("skips empty strings in the keywords array", () => {
    const cfg = { keywords: ["", "support", ""] };
    expect(matchesKeywordTrigger("support center", cfg)).toBe(true);
    expect(matchesKeywordTrigger("nope", cfg)).toBe(false);
  });
});

describe("node classification helpers", () => {
  it("isAutoAdvancing covers start + send_message + send_media + condition + set_tag", () => {
    expect(isAutoAdvancing("start")).toBe(true);
    expect(isAutoAdvancing("send_message")).toBe(true);
    expect(isAutoAdvancing("send_media")).toBe(true);
    expect(isAutoAdvancing("condition")).toBe(true);
    expect(isAutoAdvancing("set_tag")).toBe(true);
    expect(isAutoAdvancing("send_buttons")).toBe(false);
    expect(isAutoAdvancing("send_list")).toBe(false);
    expect(isAutoAdvancing("collect_input")).toBe(false);
    expect(isAutoAdvancing("handoff")).toBe(false);
    expect(isAutoAdvancing("end")).toBe(false);
  });

  it("isSuspending covers the input-requiring nodes", () => {
    expect(isSuspending("send_buttons")).toBe(true);
    expect(isSuspending("send_list")).toBe(true);
    expect(isSuspending("collect_input")).toBe(true);
    expect(isSuspending("start")).toBe(false);
    expect(isSuspending("send_message")).toBe(false);
    expect(isSuspending("condition")).toBe(false);
    expect(isSuspending("set_tag")).toBe(false);
    expect(isSuspending("handoff")).toBe(false);
    expect(isSuspending("end")).toBe(false);
  });

  it("isTerminal covers handoff + end", () => {
    expect(isTerminal("handoff")).toBe(true);
    expect(isTerminal("end")).toBe(true);
    expect(isTerminal("start")).toBe(false);
    expect(isTerminal("send_buttons")).toBe(false);
    expect(isTerminal("condition")).toBe(false);
  });

  it("the three classifications are mutually exclusive for known node types", () => {
    const types = [
      "start",
      "send_message",
      "send_buttons",
      "send_list",
      "send_media",
      "collect_input",
      "condition",
      "set_tag",
      "handoff",
      "end",
    ];
    for (const t of types) {
      const flags = [isAutoAdvancing(t), isSuspending(t), isTerminal(t)];
      expect(flags.filter(Boolean).length).toBe(1);
    }
  });
});

describe("evaluateConditionPredicate", () => {
  it("present: true when subject has a value", () => {
    expect(
      evaluateConditionPredicate({
        operator: "present",
        subjectValue: "alice@example.com",
        configValue: undefined,
      }),
    ).toBe(true);
  });

  it("present: false when subject is undefined or empty", () => {
    expect(
      evaluateConditionPredicate({
        operator: "present",
        subjectValue: undefined,
        configValue: undefined,
      }),
    ).toBe(false);
    expect(
      evaluateConditionPredicate({
        operator: "present",
        subjectValue: "",
        configValue: undefined,
      }),
    ).toBe(false);
  });

  it("absent: inverse of present", () => {
    expect(
      evaluateConditionPredicate({
        operator: "absent",
        subjectValue: undefined,
        configValue: undefined,
      }),
    ).toBe(true);
    expect(
      evaluateConditionPredicate({
        operator: "absent",
        subjectValue: "x",
        configValue: undefined,
      }),
    ).toBe(false);
  });

  it("equals: exact string comparison; case-sensitive", () => {
    expect(
      evaluateConditionPredicate({
        operator: "equals",
        subjectValue: "VIP",
        configValue: "VIP",
      }),
    ).toBe(true);
    expect(
      evaluateConditionPredicate({
        operator: "equals",
        subjectValue: "vip",
        configValue: "VIP",
      }),
    ).toBe(false);
  });

  it("equals: undefined subject never matches (even against empty)", () => {
    expect(
      evaluateConditionPredicate({
        operator: "equals",
        subjectValue: undefined,
        configValue: "",
      }),
    ).toBe(false);
  });

  it("contains: substring match", () => {
    expect(
      evaluateConditionPredicate({
        operator: "contains",
        subjectValue: "support@example.com",
        configValue: "@example.com",
      }),
    ).toBe(true);
    expect(
      evaluateConditionPredicate({
        operator: "contains",
        subjectValue: "support@other.com",
        configValue: "@example.com",
      }),
    ).toBe(false);
  });

  it("contains: undefined subject never matches", () => {
    expect(
      evaluateConditionPredicate({
        operator: "contains",
        subjectValue: undefined,
        configValue: "anything",
      }),
    ).toBe(false);
  });
});

function makeRun(overrides: Record<string, unknown> = {}) {
  return {
    _id: "run-1",
    flowId: "flow-1",
    accountId: "acct-1",
    userId: "u-1",
    contactId: "ct-1",
    conversationId: "cv-1",
    status: "active",
    currentNodeKey: "ask_name",
    transitionSeq: 0,
    lastPromptMessageId: null,
    vars: {} as Record<string, unknown>,
    repromptCount: 0,
    startedAt: new Date(),
    lastAdvancedAt: new Date(),
    endedAt: null,
    endReason: null,
    ...overrides,
  };
}

const BUTTONS_NODE = {
  id: "n2",
  node_key: "choose",
  node_type: "send_buttons",
  position_x: 0,
  position_y: 0,
  config: {
    text: "Hi {{vars.name}}, please choose an option.",
    header_text: "Welcome {{vars.name}}",
    buttons: [
      { reply_id: "yes", title: "Yes, {{vars.name}}", next_node_key: "done" },
      { reply_id: "no_{{vars.name}}", title: "No thanks", next_node_key: "done" },
    ],
  },
};

const LIST_NODE = {
  id: "n3",
  node_key: "pick",
  node_type: "send_list",
  position_x: 0,
  position_y: 0,
  config: {
    text: "{{vars.name}}, pick a plan.",
    button_label: "{{vars.name}}'s plans",
    footer_text: "Prices for {{vars.name}}",
    sections: [
      {
        title: "Plans for {{vars.name}}",
        rows: [
          {
            reply_id: "basic",
            title: "Basic for {{vars.name}}",
            description: "Best for {{vars.name}}",
            next_node_key: "done",
          },
          { reply_id: "pro", title: "Pro", next_node_key: "done" },
        ],
      },
    ],
  },
};

function flowWithNext(next: "choose" | "pick") {
  return {
    id: "flow-1",
    account_id: "acct-1",
    user_id: "u-1",
    status: "active",
    trigger_type: "manual",
    trigger_config: {},
    entry_node_id: "ask_name",
    fallback_policy: {
      on_unknown_reply: "reprompt",
      max_reprompts: 2,
      on_timeout_hours: 24,
      on_exhaust: "handoff",
    },
    nodes: [
      {
        id: "n1",
        node_key: "ask_name",
        node_type: "collect_input",
        position_x: 0,
        position_y: 0,
        config: {
          prompt_text: "What's your name?",
          var_key: "name",
          next_node_key: next,
        },
      },
      BUTTONS_NODE,
      LIST_NODE,
      {
        id: "n9",
        node_key: "done",
        node_type: "end",
        position_x: 0,
        position_y: 0,
        config: {},
      },
    ],
    created_at: "2026-01-01T00:00:00Z",
  };
}

function dispatch(message: ParsedInbound) {
  return dispatchInboundToFlows({
    accountId: "acct-1",
    userId: "u-1",
    contactId: "ct-1",
    conversationId: "cv-1",
    message,
    isFirstInboundMessage: false,
  });
}

function text(t: string): ParsedInbound {
  return { kind: "text", text: t, meta_message_id: `m-${t}` };
}

describe("send_buttons / send_list interpolate {{vars.*}} (#553)", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    h.activeRuns = [makeRun({ vars: {} })];
    h.flows = [flowWithNext("choose")];
    h.events = [];
    h.runUpdates = [];
  });

  it("send_buttons after collect_input renders body, header and button titles", async () => {
    const result = await dispatch(text("Alice"));

    expect(result).toMatchObject({ consumed: true, outcome: "advanced" });
    expect(h.sendButtons).toHaveBeenCalledTimes(1);
    const args = h.sendButtons.mock.calls[0][0];
    expect(args.bodyText).toBe("Hi Alice, please choose an option.");
    expect(args.headerText).toBe("Welcome Alice");
    expect(args.footerText).toBeUndefined();
    expect(args.buttons).toEqual([
      { id: "yes", title: "Yes, Alice" },
      { id: "no_{{vars.name}}", title: "No thanks" },
    ]);
    expect(h.runUpdates).toContainEqual(
      expect.objectContaining({ current_node_key: "choose" }),
    );
  });

  it("send_list after collect_input renders body, button label, footer, section and row text", async () => {
    h.flows = [flowWithNext("pick")];

    const result = await dispatch(text("Alice"));

    expect(result).toMatchObject({ consumed: true, outcome: "advanced" });
    expect(h.sendList).toHaveBeenCalledTimes(1);
    const args = h.sendList.mock.calls[0][0];
    expect(args.bodyText).toBe("Alice, pick a plan.");
    expect(args.buttonLabel).toBe("Alice's plans");
    expect(args.footerText).toBe("Prices for Alice");
    expect(args.headerText).toBeUndefined();
    expect(args.sections).toEqual([
      {
        title: "Plans for Alice",
        rows: [
          { id: "basic", title: "Basic for Alice", description: "Best for Alice" },
          { id: "pro", title: "Pro", description: undefined },
        ],
      },
    ]);
  });

  it("reprompt re-sends the interactive node with the same interpolation", async () => {
    h.activeRuns = [
      makeRun({ currentNodeKey: "choose", vars: { name: "Alice" } }),
    ];

    const result = await dispatch(text("huh?"));

    expect(result).toMatchObject({ consumed: true, outcome: "fallback_fired" });
    expect(h.sendButtons).toHaveBeenCalledTimes(1);
    expect(h.sendButtons.mock.calls[0][0].bodyText).toBe(
      "Hi Alice, please choose an option.",
    );
    expect(h.sendButtons.mock.calls[0][0].buttons[0]).toEqual({
      id: "yes",
      title: "Yes, Alice",
    });
  });

  it("a send failure (e.g. an interpolated title over Meta's limit) is logged and fails the run", async () => {
    h.sendButtons.mockRejectedValueOnce(
      new Error(
        'Interactive button title "Yes, Bartholomew Montgomery" exceeds 20 chars.',
      ),
    );

    const result = await dispatch(text("Bartholomew Montgomery"));

    expect(result).toMatchObject({ consumed: true, outcome: "completed" });
    expect(h.events).toContainEqual(
      expect.objectContaining({
        event_type: "error",
        node_key: "choose",
        payload: {
          reason: "send_buttons_failed",
          detail: expect.stringContaining("exceeds 20 chars"),
        },
      }),
    );
    expect(h.runUpdates).toContainEqual(
      expect.objectContaining({
        status: "failed",
        endReason: "send_buttons_failed",
      }),
    );
  });
});
