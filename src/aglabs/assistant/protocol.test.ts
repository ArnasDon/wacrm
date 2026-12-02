import { describe, expect, it } from "vitest";
import { automationRequest, parseAction, parseAnswer, templateRequest } from "./protocol";

describe("parseAnswer", () => {
  it("reads JSON wrapped in a code fence", () => {
    const out = parseAnswer('```json\n{"reply":"Oi","actions":[{"kind":"quick_reply","title":"A","text":"B"}]}\n```');
    expect(out.reply).toBe("Oi");
    expect(out.actions).toEqual([{ kind: "quick_reply", title: "A", text: "B" }]);
  });

  it("falls back to plain text", () => {
    expect(parseAnswer("Só texto")).toEqual({ reply: "Só texto", actions: [] });
  });

  it("drops malformed or unknown actions and caps at three", () => {
    const actions = [
      { kind: "delete_everything" },
      { kind: "quick_reply", title: "", text: "x" },
      ...Array.from({ length: 5 }, (_, i) => ({ kind: "quick_reply", title: `T${i}`, text: "x" })),
    ];
    const out = parseAnswer(JSON.stringify({ reply: "ok", actions }));
    expect(out.actions).toHaveLength(3);
    expect(out.actions.every((a) => a.kind === "quick_reply")).toBe(true);
  });
});

describe("parseAction", () => {
  it("only opens known screens", () => {
    expect(parseAction({ kind: "open", href: "/automations", label: "Ver" })).not.toBeNull();
    expect(parseAction({ kind: "open", href: "/settings?tab=templates" })).not.toBeNull();
    expect(parseAction({ kind: "open", href: "https://evil.example" })).toBeNull();
    expect(parseAction({ kind: "open", href: "/api/automations" })).toBeNull();
  });

  it("requires a sample for every template variable", () => {
    const base = { kind: "template", name: "oi", category: "Utility", body: "Oi {{1}}, tudo bem {{2}}?" };
    expect(parseAction({ ...base, samples: ["Ana"] })).toBeNull();
    expect(parseAction({ ...base, samples: ["Ana", "hoje"] })).not.toBeNull();
    expect(parseAction({ ...base, name: "Com Espaço", samples: ["a", "b"] })).toBeNull();
  });

  it("rejects automations with an unsupported step", () => {
    const a = {
      kind: "automation",
      name: "X",
      trigger: { type: "first_inbound_message" },
      steps: [{ type: "send_message", text: "Oi" }, { type: "send_webhook", url: "http://x" }],
    };
    expect(parseAction(a)).toBeNull();
  });
});

describe("request builders", () => {
  it("creates automations switched off", () => {
    const a = parseAction({
      kind: "automation",
      name: "Preço",
      trigger: { type: "keyword_match", keywords: ["preço"] },
      steps: [{ type: "send_message", text: "Nossos preços…" }, { type: "wait", amount: 2, unit: "hours" }],
    });
    if (!a || a.kind !== "automation") throw new Error("parse failed");
    const body = automationRequest(a);
    expect(body.is_active).toBe(false);
    expect(body.trigger_config).toMatchObject({ keywords: ["preço"], match_type: "word" });
    expect(body.steps[1]).toEqual({ step_type: "wait", step_config: { amount: 2, unit: "hours" } });
  });

  it("sends template samples only when there are variables", () => {
    const a = parseAction({ kind: "template", name: "aviso", category: "Marketing", body: "Promoção hoje", samples: [] });
    if (!a || a.kind !== "template") throw new Error("parse failed");
    expect(templateRequest(a)).toEqual({ name: "aviso", category: "Marketing", language: "pt_BR", body_text: "Promoção hoje" });
  });
});

describe("sales cards (#47)", () => {
  const id = "0b8f6c1e-9a5d-4c2f-8e3b-1d2c3b4a5f60";
  it("accepts a message draft and a note only with real ids", () => {
    expect(parseAction({ kind: "message_draft", conversationId: id, contactName: "Ana", text: "Oi Ana!" })).toEqual({
      kind: "message_draft",
      conversationId: id,
      contactName: "Ana",
      text: "Oi Ana!",
    });
    expect(parseAction({ kind: "message_draft", conversationId: "abc", text: "Oi" })).toBeNull();
    expect(parseAction({ kind: "note", contactId: id, text: "Prefere Pix." })).toMatchObject({ kind: "note", contactName: "Contato" });
    expect(parseAction({ kind: "note", contactId: id, text: "  " })).toBeNull();
  });
});
