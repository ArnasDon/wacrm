// AG LABS: tools of the customer-service agent (migration 9019). After
// each turn the agent reads the conversation once more and says, as JSON,
// what the CRM should record: the customer's name, e-mail and tags, and a
// deal to open or move forward in the Funil. This file is pure: the
// prompt, the parsing and the checks that keep the model from inventing.
// Nothing is written unless it can be traced back to the conversation.

export type AgentTool = "deals" | "contact";
export const AGENT_TOOLS: readonly AgentTool[] = ["deals", "contact"];

export function normalizeAgentTools(raw: unknown): AgentTool[] {
  if (!Array.isArray(raw)) return [...AGENT_TOOLS];
  return AGENT_TOOLS.filter((t) => raw.includes(t));
}

export interface ToolStage {
  id: string;
  name: string;
  position: number;
}

export interface ToolPipeline {
  id: string;
  name: string;
  /** In position order. */
  stages: ToolStage[];
}

export interface ToolState {
  tools: AgentTool[];
  contact: { name: string | null; email: string | null; tagIds: string[] };
  /** The account's tags. */
  tags: { id: string; name: string }[];
  /** In creation order; the first is the main funil. */
  pipelines: ToolPipeline[];
  openDeal: { id: string; title: string; value: number; pipelineId: string; stageId: string } | null;
  currency: string;
}

export interface Turn {
  role: "user" | "assistant";
  content: string;
}

export interface ToolPlan {
  name?: string;
  email?: string;
  /** Tag ids to add. */
  tagIds: string[];
  deal?:
    | { action: "create"; title: string; value: number | null; stageId: string }
    | { action: "move"; dealId: string; stageId: string; value: number | null };
}

const MAX_TURNS = 20;
const MAX_CHARS = 600;
const MAX_TAGS = 3;

/** Stages the agent may use: all but the last of each funil (closing is the team's). */
function usableStages(p: ToolPipeline): ToolStage[] {
  return p.stages.length > 1 ? p.stages.slice(0, -1) : p.stages;
}

function money(value: number, currency: string): string {
  try {
    return new Intl.NumberFormat("pt-BR", { style: "currency", currency }).format(value);
  } catch {
    return String(value);
  }
}

/** The instructions for the extra model call; null when no tool is on. */
export function toolsPrompt(state: ToolState): string | null {
  const deals = state.tools.includes("deals") && state.pipelines.some((p) => p.stages.length > 0);
  const contact = state.tools.includes("contact");
  if (!deals && !contact) return null;

  const lines = [
    "Você registra no CRM o que a conversa de WhatsApp abaixo mostra. Responda só com JSON, neste formato:",
    '{"nome":null,"email":null,"tags":[],"negocio":{"acao":"nenhuma","funil":null,"etapa":null,"titulo":null,"valor":null}}',
    "Regras:",
  ];
  if (contact) {
    lines.push(
      "- nome: o nome que o próprio cliente disse ser o dele. Senão null.",
      "- email: o e-mail que o cliente escreveu. Senão null.",
      state.tags.length
        ? "- tags: só nomes da lista de tags que claramente se aplicam ao cliente. Senão []."
        : "- tags: sempre []."
    );
  }
  if (deals) {
    lines.push(
      '- negocio.acao "criar": não há negócio aberto e o cliente mostrou interesse concreto em comprar ou contratar (pediu preço, orçamento, horário ou fez um pedido). titulo: o que ele quer, curto. etapa: normalmente a primeira.',
      '- negocio.acao "mover": há negócio aberto e a conversa mostra que ele avançou; etapa: uma etapa posterior à atual.',
      "- valor: só um preço que foi dito na conversa. Senão null.",
      "- funil e etapa: nomes exatos da lista."
    );
  }
  lines.push('- Na dúvida, null, [] ou "nenhuma". Nunca invente.', "", "CRM:");
  if (contact) {
    lines.push(`Contato: nome ${state.contact.name ? `"${state.contact.name}"` : "vazio"}, e-mail ${state.contact.email ? "preenchido" : "vazio"}.`);
    if (state.tags.length) lines.push(`Tags: ${state.tags.map((t) => t.name).join(", ")}.`);
  }
  if (deals) {
    for (const p of state.pipelines) {
      const stages = usableStages(p);
      if (stages.length) lines.push(`Funil "${p.name}": ${stages.map((s) => s.name).join(" → ")}.`);
    }
    const d = state.openDeal;
    if (d) {
      const pipeline = state.pipelines.find((p) => p.id === d.pipelineId);
      const stage = pipeline?.stages.find((s) => s.id === d.stageId);
      lines.push(
        `Negócio aberto: "${d.title}"${d.value > 0 ? ` (${money(d.value, state.currency)})` : ""}, funil "${pipeline?.name ?? "?"}", etapa "${stage?.name ?? "?"}".`
      );
    } else {
      lines.push("Negócio aberto: nenhum.");
    }
  }
  return lines.join("\n");
}

/** The conversation as one user message, so every provider reads it the same way. */
export function transcript(turns: Turn[]): string {
  const text = turns
    .slice(-MAX_TURNS)
    .filter((t) => t.content.trim())
    .map((t) => {
      const body = t.content.trim().replace(/\s+/g, " ");
      return `${t.role === "user" ? "Cliente" : "Atendimento"}: ${body.length > MAX_CHARS ? `${body.slice(0, MAX_CHARS)}…` : body}`;
    })
    .join("\n");
  return `Conversa:\n${text}\n\nResponda só com o JSON.`;
}

/** The first JSON object in the answer, fences and chatter around it ignored. */
export function parseToolsAnswer(raw: string): Record<string, unknown> | null {
  const start = raw.indexOf("{");
  const end = raw.lastIndexOf("}");
  if (start < 0 || end <= start) return null;
  try {
    const value = JSON.parse(raw.slice(start, end + 1)) as unknown;
    return value && typeof value === "object" && !Array.isArray(value) ? (value as Record<string, unknown>) : null;
  } catch {
    return null;
  }
}

const str = (v: unknown): string | null => (typeof v === "string" && v.trim() ? v.trim() : null);
const fold = (s: string) => s.normalize("NFD").replace(/\p{M}/gu, "").toLowerCase().trim();
const EMAIL = /^[^\s@<>()"',;:]+@[^\s@<>()"',;:]+\.[a-z]{2,}$/i;

/** An amount as written in Brazil ("1.500,90", "1.500", "49,90") or plainly ("49.90", "150"). */
export function parseAmount(written: string): number | null {
  const raw = written.replace(/[^\d.,]/g, "").replace(/[.,]$/, "");
  if (!/\d/.test(raw)) return null;
  let plain: string;
  if (raw.includes(",")) plain = raw.replace(/\./g, "").replace(",", ".");
  else if (/^\d{1,3}(\.\d{3})+$/.test(raw)) plain = raw.replace(/\./g, "");
  else plain = raw;
  const n = Number(plain);
  return Number.isFinite(n) && n > 0 ? Math.round(n * 100) / 100 : null;
}

/** Every amount written in the texts. */
export function amountsIn(texts: string[]): Set<number> {
  const out = new Set<number>();
  for (const text of texts) {
    for (const m of text.matchAll(/\d[\d.,]*/g)) {
      const n = parseAmount(m[0]);
      if (n !== null) out.add(n);
    }
  }
  return out;
}

/** No name yet, or only the phone number in its place. */
function nameIsPlaceholder(name: string): boolean {
  const compact = name.replace(/[\s+().-]/g, "");
  return !compact || /^\d{8,}$/.test(compact);
}

/**
 * What may be written, after the checks: a name the customer wrote, only
 * over an empty or partial one ("Ana" → "Ana Souza"); an e-mail the
 * customer wrote, only into an empty field; existing tags only, added,
 * never removed; a deal opened only when the customer has none open, or
 * moved forward only, never into the last stage; a value only when that
 * amount appears in the conversation.
 */
export function planToolActions(answer: Record<string, unknown> | null, state: ToolState, turns: Turn[]): ToolPlan {
  const plan: ToolPlan = { tagIds: [] };
  if (!answer) return plan;
  const customer = turns.filter((t) => t.role === "user").map((t) => t.content);
  const customerText = fold(customer.join("\n"));

  if (state.tools.includes("contact")) {
    const name = str(answer.nome)?.replace(/\s+/g, " ");
    if (name && name.length <= 80 && customerText.includes(fold(name))) {
      const current = state.contact.name?.trim() ?? "";
      const partial = current && fold(name).startsWith(fold(current)) && fold(name) !== fold(current);
      if (nameIsPlaceholder(current) || partial) plan.name = name;
    }
    const email = str(answer.email)?.toLowerCase();
    if (email && EMAIL.test(email) && !state.contact.email?.trim() && customer.join("\n").toLowerCase().includes(email)) {
      plan.email = email;
    }
    const wanted = Array.isArray(answer.tags) ? answer.tags.map(str).filter((t): t is string => !!t) : [];
    for (const w of wanted) {
      const tag = state.tags.find((t) => fold(t.name) === fold(w));
      if (tag && !state.contact.tagIds.includes(tag.id) && !plan.tagIds.includes(tag.id)) plan.tagIds.push(tag.id);
      if (plan.tagIds.length >= MAX_TAGS) break;
    }
  }

  const deal = answer.negocio && typeof answer.negocio === "object" ? (answer.negocio as Record<string, unknown>) : null;
  const action = str(deal?.acao);
  if (state.tools.includes("deals") && deal && (action === "criar" || action === "mover")) {
    const said =
      typeof deal.valor === "number" && deal.valor > 0
        ? Math.round(deal.valor * 100) / 100
        : parseAmount(str(deal.valor) ?? "");
    const value = said !== null && amountsIn(turns.map((t) => t.content)).has(said) ? said : null;
    const stageName = str(deal.etapa);
    const pipelineName = str(deal.funil);

    if (action === "criar" && !state.openDeal) {
      const title = str(deal.titulo)?.replace(/\s+/g, " ").slice(0, 80);
      const pipeline =
        state.pipelines.find((p) => pipelineName && fold(p.name) === fold(pipelineName) && p.stages.length) ??
        state.pipelines.find((p) => p.stages.length);
      if (title && pipeline) {
        const stages = usableStages(pipeline);
        const stage = stages.find((s) => stageName && fold(s.name) === fold(stageName)) ?? stages[0];
        if (stage) plan.deal = { action: "create", title, value, stageId: stage.id };
      }
    }
    if (action === "mover" && state.openDeal && stageName) {
      const open = state.openDeal;
      const pipeline = state.pipelines.find((p) => p.id === open.pipelineId);
      const from = pipeline?.stages.find((s) => s.id === open.stageId);
      const to = pipeline && usableStages(pipeline).find((s) => fold(s.name) === fold(stageName));
      if (to && from && to.position > from.position) {
        plan.deal = { action: "move", dealId: open.id, stageId: to.id, value: open.value > 0 ? null : value };
      }
    }
  }
  return plan;
}

export function planIsEmpty(plan: ToolPlan): boolean {
  return !plan.name && !plan.email && plan.tagIds.length === 0 && !plan.deal;
}

/** The note left on the contact, so the team sees what the agent did. */
export function toolsNote(
  agentName: string,
  done: { name?: string; email?: string; tags: string[]; deal?: { action: "create" | "move"; title: string; stage: string; value: number | null } },
  currency: string
): string | null {
  const parts: string[] = [];
  if (done.deal?.action === "create") {
    parts.push(`abriu o negócio "${done.deal.title}"${done.deal.value ? ` (${money(done.deal.value, currency)})` : ""} em ${done.deal.stage}`);
  } else if (done.deal) {
    parts.push(`moveu "${done.deal.title}" para ${done.deal.stage}`);
  }
  const card = [
    done.name && `nome ${done.name}`,
    done.email && `e-mail ${done.email}`,
    done.tags.length > 0 && `${done.tags.length === 1 ? "tag" : "tags"} ${done.tags.join(", ")}`,
  ].filter((p): p is string => !!p);
  if (card.length) parts.push(`completou a ficha: ${card.join(", ")}`);
  if (!parts.length) return null;
  const text = parts.join("; ");
  return `${agentName}: ${text.charAt(0).toUpperCase()}${text.slice(1)}.`;
}
