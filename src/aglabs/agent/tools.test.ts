import { describe, expect, it } from "vitest";
import {
  amountsIn,
  normalizeAgentTools,
  parseAmount,
  parseToolsAnswer,
  planIsEmpty,
  planToolActions,
  toolsNote,
  toolsPrompt,
  transcript,
  type ToolState,
  type Turn,
} from "./tools";

const state: ToolState = {
  tools: ["deals", "contact"],
  contact: { name: "5564992754255", email: null, tagIds: [] },
  tags: [
    { id: "t-vip", name: "VIP" },
    { id: "t-barba", name: "Barba" },
  ],
  pipelines: [
    {
      id: "p1",
      name: "Vendas",
      stages: [
        { id: "s1", name: "Novo lead", position: 0 },
        { id: "s2", name: "Qualificado", position: 1 },
        { id: "s3", name: "Proposta enviada", position: 2 },
        { id: "s4", name: "Ganho", position: 3 },
      ],
    },
  ],
  openDeal: null,
  currency: "BRL",
};

const turns: Turn[] = [
  { role: "user", content: "Oi, meu nome é Ana Souza. Quanto custa corte e barba?" },
  { role: "assistant", content: "Oi, Ana! Corte e barba fica R$ 60,00." },
  { role: "user", content: "Quero marcar sábado. Meu e-mail é Ana.Souza@exemplo.com" },
];

describe("normalizeAgentTools", () => {
  it("defaults to both and keeps only known tools", () => {
    expect(normalizeAgentTools(undefined)).toEqual(["deals", "contact"]);
    expect(normalizeAgentTools(["contact", "x"])).toEqual(["contact"]);
    expect(normalizeAgentTools([])).toEqual([]);
  });
});

describe("amounts", () => {
  it("reads amounts the Brazilian way and plainly", () => {
    expect(parseAmount("R$ 1.500,90")).toBe(1500.9);
    expect(parseAmount("1.500")).toBe(1500);
    expect(parseAmount("49.90")).toBe(49.9);
    expect(parseAmount("abc")).toBeNull();
    expect([...amountsIn(["fica R$ 60,00 ou 2x de 35"])]).toEqual([60, 2, 35]);
  });
});

describe("toolsPrompt", () => {
  it("lists the usable stages, never the last one", () => {
    const prompt = toolsPrompt(state)!;
    expect(prompt).toContain('Funil "Vendas": Novo lead → Qualificado → Proposta enviada.');
    expect(prompt).not.toContain("Ganho");
    expect(prompt).toContain("Tags: VIP, Barba.");
  });

  it("is null with every tool off", () => {
    expect(toolsPrompt({ ...state, tools: [] })).toBeNull();
  });

  it("puts the conversation in one message", () => {
    expect(transcript(turns)).toMatch(/^Conversa:\nCliente: Oi, meu nome é Ana Souza\./);
  });
});

describe("parseToolsAnswer", () => {
  it("finds the JSON inside fences and chatter", () => {
    expect(parseToolsAnswer('```json\n{"nome":"Ana"}\n```')).toEqual({ nome: "Ana" });
    expect(parseToolsAnswer("nada")).toBeNull();
  });
});

describe("planToolActions", () => {
  const answer = {
    nome: "Ana Souza",
    email: "ana.souza@exemplo.com",
    tags: ["barba", "Inexistente"],
    negocio: { acao: "criar", funil: "Vendas", etapa: "Novo lead", titulo: "Corte e barba", valor: 60 },
  };

  it("records what the conversation shows", () => {
    expect(planToolActions(answer, state, turns)).toEqual({
      name: "Ana Souza",
      email: "ana.souza@exemplo.com",
      tagIds: ["t-barba"],
      deal: { action: "create", title: "Corte e barba", value: 60, stageId: "s1" },
    });
  });

  it("drops what the customer never wrote", () => {
    const plan = planToolActions(
      { ...answer, nome: "Maria Lima", email: "maria@exemplo.com", negocio: { ...answer.negocio, valor: 900 } },
      state,
      turns
    );
    expect(plan.name).toBeUndefined();
    expect(plan.email).toBeUndefined();
    expect(plan.deal).toMatchObject({ action: "create", value: null });
  });

  it("never overwrites a real name or a filled e-mail, but completes a first name", () => {
    const kept = planToolActions(answer, { ...state, contact: { name: "Aninha", email: "x@y.com", tagIds: [] } }, turns);
    expect(kept.name).toBeUndefined();
    expect(kept.email).toBeUndefined();
    expect(planToolActions(answer, { ...state, contact: { name: "Ana", email: null, tagIds: [] } }, turns).name).toBe("Ana Souza");
  });

  it("opens no second deal and never uses the last stage", () => {
    const open = { id: "d1", title: "Corte", value: 0, pipelineId: "p1", stageId: "s1" };
    expect(planToolActions(answer, { ...state, openDeal: open }, turns).deal).toBeUndefined();
    expect(
      planToolActions({ negocio: { acao: "criar", etapa: "Ganho", titulo: "Corte" } }, state, turns).deal
    ).toMatchObject({ stageId: "s1" });
  });

  it("moves forward only, and not into the last stage", () => {
    const open = { id: "d1", title: "Corte", value: 0, pipelineId: "p1", stageId: "s2" };
    const move = (etapa: string) =>
      planToolActions({ negocio: { acao: "mover", etapa, valor: "R$ 60" } }, { ...state, openDeal: open }, turns).deal;
    expect(move("Proposta enviada")).toEqual({ action: "move", dealId: "d1", stageId: "s3", value: 60 });
    expect(move("Novo lead")).toBeUndefined();
    expect(move("Ganho")).toBeUndefined();
  });

  it("does nothing with a tool off or a bad answer", () => {
    expect(planIsEmpty(planToolActions(answer, { ...state, tools: [] }, turns))).toBe(true);
    expect(planIsEmpty(planToolActions(null, state, turns))).toBe(true);
    expect(planToolActions(answer, { ...state, tools: ["contact"] }, turns).deal).toBeUndefined();
  });
});

describe("toolsNote", () => {
  it("tells the team what the agent did, in one line", () => {
    expect(
      toolsNote(
        "Atendimento",
        { email: "ana@x.com", tags: ["VIP"], deal: { action: "create", title: "Corte e barba", stage: "Novo lead", value: 60 } },
        "BRL"
      )
    ).toMatch(/^Atendimento: Abriu o negócio "Corte e barba" \(R\$\s?60,00\) em Novo lead; completou a ficha: e-mail ana@x\.com, tag VIP\.$/);
    expect(toolsNote("Atendimento", { tags: [] }, "BRL")).toBeNull();
  });
});
