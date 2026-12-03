import { describe, expect, it } from "vitest";
import { dropConnectHelp, restoreMessages, type ChatMessage } from "./chat";

describe("restoreMessages", () => {
  it("ignores anything that is not a list", () => {
    expect(restoreMessages(null)).toEqual([]);
    expect(restoreMessages({ version: 2, messages: [] })).toEqual([]);
    expect(restoreMessages("oi")).toEqual([]);
  });

  it("drops malformed messages and actions", () => {
    const out = restoreMessages([
      null,
      { id: 1, role: "user", content: "x" },
      { id: "a", role: "system", content: "x" },
      { id: "b", role: "user", content: "Oi" },
      {
        id: "c",
        role: "assistant",
        content: "Preparei",
        actions: [{ action: { kind: "delete" } }, { action: { kind: "quick_reply", title: "T", text: "x" }, status: "weird" }],
      },
    ]);
    expect(out.map((m) => m.id)).toEqual(["b", "c"]);
    expect(out[1].actions).toHaveLength(1);
    expect(out[1].actions?.[0].status).toBe("pending");
  });

  it("turns a card left running by a closed tab back into pending", () => {
    const out = restoreMessages([
      {
        id: "c",
        role: "assistant",
        content: "",
        actions: [
          {
            id: "11111111-1111-4111-8111-111111111111",
            action: { kind: "quick_reply", title: "Oi", text: "Olá!" },
            status: "running",
            proposedAt: "2026-12-01T10:00:00Z",
          },
        ],
      },
    ]);
    expect(out[0].actions?.[0]).toMatchObject({
      id: "11111111-1111-4111-8111-111111111111",
      status: "pending",
      proposedAt: "2026-12-01T10:00:00Z",
    });
  });

  it("validates old cards like a fresh answer", () => {
    const out = restoreMessages([
      {
        id: "c",
        role: "assistant",
        content: "",
        actions: [
          { action: { kind: "template", name: "oi", category: "Utility", body: "Oi {{1}}" }, status: "pending" },
          { action: { kind: "open", href: "https://evil.example" } },
          { action: { kind: "open", href: "/inbox", label: "Ver" }, href: "//evil.example" },
        ],
      },
    ]);
    expect(out[0].actions).toHaveLength(1);
    expect(out[0].actions?.[0].href).toBeUndefined();
    expect(out[0].actions?.[0].id).toMatch(/^[0-9a-f-]{36}$/);
  });
});

describe("connection cards", () => {
  const oldCard = {
    id: "needs-key",
    role: "assistant",
    content: "Conecte no Atendimento.",
    error: true,
    actions: [{ id: "connect", action: { kind: "open", href: "/agente", label: "Conectar a IA" } }],
  };

  it("takes old connection cards to Tom rather than Atendimento", () => {
    const [turn] = restoreMessages([oldCard]);
    expect(turn.actions?.[0].action).toMatchObject({ href: "/assistente/conectar" });
    expect(turn.content).not.toContain("Atendimento");
  });

  it("hides the connect button when the member cannot edit settings", () => {
    expect(restoreMessages([oldCard], false)[0].actions).toEqual([]);
  });

  it("does not change an ordinary link to Atendimento in a successful answer", () => {
    expect(restoreMessages([{ ...oldCard, error: false }])[0].actions?.[0].action).toMatchObject({ href: "/agente" });
  });

  it("keeps the briefing conversation of a request, for Tentar de novo", () => {
    const [turn] = restoreMessages([{ id: "u1", role: "user", content: "Resuma", focus: { conversationId: "c1" } }]);
    expect(turn.focus).toEqual({ conversationId: "c1" });
    expect(restoreMessages([{ id: "u2", role: "user", content: "Oi", focus: { conversationId: 3 } }])[0].focus).toBeUndefined();
  });
});

describe("dropConnectHelp", () => {
  const help = (id: string): ChatMessage => ({
    id,
    role: "assistant",
    error: true,
    content: "Para eu funcionar, um administrador precisa conectar a IA da empresa.",
  });
  const user = (id: string, content = "oi"): ChatMessage => ({ id, role: "user", content });

  it("drops the notice and the request it answered", () => {
    expect(dropConnectHelp([user("u1"), help("a1")])).toEqual([]);
  });

  it("keeps real answers and other failures", () => {
    const answer: ChatMessage = { id: "a2", role: "assistant", content: "Olá!" };
    const failed: ChatMessage = { id: "a3", role: "assistant", content: "Falhou", error: true };
    expect(dropConnectHelp([user("u1"), help("a1"), user("u2"), answer, user("u3"), failed])).toEqual([
      user("u2"),
      answer,
      user("u3"),
      failed,
    ]);
  });

  it("returns the same array when there is nothing to drop", () => {
    const list = [user("u1")];
    expect(dropConnectHelp(list)).toBe(list);
  });
});
