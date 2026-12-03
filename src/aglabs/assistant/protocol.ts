// AG LABS: what the assistant may propose (#38). The model answers in
// JSON; anything it proposes is only a draft card until a person clicks
// Confirmar, and then it goes through the app's own API routes, with
// their own permission checks. Nothing here sends to customers or
// deletes anything.

export interface ChatTurn {
  role: "user" | "assistant";
  content: string;
}

export type AutomationTrigger =
  | { type: "keyword_match"; keywords: string[] }
  | { type: "first_inbound_message" }
  | { type: "new_message_received" }
  | { type: "new_contact_created" };

export type AutomationStep =
  | { type: "send_message"; text: string }
  | { type: "wait"; amount: number; unit: "minutes" | "hours" | "days" }
  | { type: "close_conversation" };

export type OperatorAction =
  | { kind: "tag"; name: string }
  | { kind: "send"; contactId: string; contactName: string; phone: string; text: string }
  | { kind: "deal_close"; dealId: string; dealTitle: string; status: "won" | "lost"; version: string };

export function isOperatorAction(a: AssistantAction): a is OperatorAction {
  return a.kind === "tag" || a.kind === "send" || a.kind === "deal_close";
}

export type AssistantAction =
  | OperatorAction
  | { kind: "quick_reply"; title: string; text: string }
  | {
      kind: "template";
      name: string;
      category: "Marketing" | "Utility";
      body: string;
      samples: string[];
    }
  | {
      kind: "automation";
      name: string;
      description: string;
      trigger: AutomationTrigger;
      steps: AutomationStep[];
    }
  | { kind: "open"; href: string; label: string }
  /** A message for a customer: copied and opened in Conversas, never sent by the assistant. */
  | { kind: "message_draft"; conversationId: string; contactName: string; text: string }
  /** Commercial memory: a note saved on the contact. */
  | { kind: "note"; contactId: string; contactName: string; text: string }
  /** A small button menu, saved as an inactive draft flow (#57). */
  | { kind: "flow"; name: string; greeting: string; options: FlowOption[] }
  /** Moves an open deal to another stage of its pipeline (#47). */
  | { kind: "stage"; dealId: string; dealTitle: string; stageId: string; stageName: string }
  /** Saves a new contact. Tags are names of existing tags. */
  | { kind: "contact"; name: string; phone: string; email: string; tags: string[] }
  /** Fills in or corrects a contact's name or e-mail, and adds existing tags. */
  | { kind: "contact_edit"; contactId: string; contactName: string; name: string; email: string; tags: string[] }
  /** Opens a deal for a contact: a known one (contactId) or one saved in the same answer (contactPhone). */
  | {
      kind: "deal";
      contactId: string;
      contactPhone: string;
      contactName: string;
      title: string;
      value: number;
      stageId: string;
      stageName: string;
    };

/** Internal, logged and undoable: with autonomy on, Tom applies these
 *  himself (#47). Everything else always waits for a click. */
export const AUTONOMOUS_KINDS: ReadonlySet<AssistantAction["kind"]> = new Set([
  "note",
  "stage",
  "contact",
  "contact_edit",
  "deal",
]);

export interface FlowOption {
  label: string;
  reply: string;
  destination: "end" | "handoff";
}

export interface AssistantAnswer {
  reply: string;
  actions: AssistantAction[];
}

/** Screens the assistant may link to. */
export const OPEN_PATHS = [
  "/inicio",
  "/inbox",
  "/contacts",
  "/pipelines",
  "/automacoes",
  "/automations",
  "/flows",
  "/agents",
  "/agente",
  "/broadcasts",
  "/settings",
  "/dashboard",
];

export const MAX_ACTIONS = 3;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const MAX_TEXT = 1024;
const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

/**
 * A phone as the person typed it, as "+<digits>", or "". Without a
 * country code, 10 or 11 digits are a Brazilian number (DDD + number).
 */
export function normalizeContactPhone(raw: unknown): string {
  if (typeof raw !== "string") return "";
  const compact = raw.trim().replace(/[\s().-]/g, "");
  const digits = compact.replace(/^\+/, "");
  if (!/^\d+$/.test(digits)) return "";
  const full = compact.startsWith("+") ? digits : digits.length === 10 || digits.length === 11 ? `55${digits}` : digits;
  return /^[1-9]\d{9,14}$/.test(full) ? `+${full}` : "";
}

function tagNames(raw: unknown): string[] {
  if (!Array.isArray(raw)) return [];
  const seen = new Set<string>();
  const out: string[] = [];
  for (const t of raw) {
    const name = str(t, 60);
    if (name && !seen.has(name.toLowerCase())) {
      seen.add(name.toLowerCase());
      out.push(name);
    }
  }
  return out.slice(0, 10);
}

function email(raw: unknown): string | null {
  const v = str(raw, 200).toLowerCase();
  if (!v) return "";
  return EMAIL.test(v) ? v : null;
}

export const PROTOCOL_PROMPT = `
## Formato da resposta
Responda SEMPRE com um único objeto JSON, sem texto fora dele:
{"reply": "texto para a pessoa", "actions": [ ... ]}
- "reply": português do Brasil, curto, claro e sem jargão técnico. Pode usar listas com "- ". Não use tabelas.
- "actions": zero a ${MAX_ACTIONS} propostas. Cada uma vira um cartão que a pessoa confirma antes de valer. Nunca diga que já criou algo: diga que preparou um rascunho para ela confirmar.

Tipos de ação:
1. Resposta rápida: {"kind":"quick_reply","title":"Boas-vindas","text":"Olá! ..."}
2. Modelo de mensagem: {"kind":"template","name":"boas_vindas","category":"Utility" ou "Marketing","body":"Olá {{1}}, ...","samples":["Maria"]}
   - name: só letras minúsculas, números e _. Um exemplo em "samples" para cada variável {{n}} do corpo, na ordem.
3. Automação (fica desligada até a pessoa revisar e ativar):
   {"kind":"automation","name":"...","description":"...","trigger":{...},"steps":[...]}
   - trigger: {"type":"keyword_match","keywords":["preço","valor"]} | {"type":"first_inbound_message"} | {"type":"new_message_received"} | {"type":"new_contact_created"}
   - steps (1 a 5): {"type":"send_message","text":"..."} | {"type":"wait","amount":10,"unit":"minutes"|"hours"|"days"} | {"type":"close_conversation"}
4. Abrir uma tela: {"kind":"open","href":"/automations","label":"Abrir automações"}
   - href deve começar por: ${OPEN_PATHS.join(", ")}. Para abrir uma conversa: /inbox?c=<id da conversa>.
5. Mensagem para um cliente (a pessoa revisa e envia ela mesma em Conversas):
   {"kind":"message_draft","conversationId":"<id da conversa>","contactName":"Ana","text":"Oi Ana, ..."}
   - Só para conversas que aparecem nos dados abaixo, com o id exato. Escreva como a empresa escreveria no WhatsApp: curto, pessoal, com uma pergunta clara no fim. Use o histórico quando houver.
6. Nota na ficha do contato (memória comercial: preferências, objeções, propostas, combinados):
   {"kind":"note","contactId":"<id do contato>","contactName":"Ana","text":"Prefere pagar no Pix; pediu proposta até sexta."}
   - Só para contatos que aparecem nos dados abaixo, com o id exato. Fatos, não opiniões; o que a pessoa conta no chat sobre o cliente conta como fato.
7. Fluxo com menu de botões (fica como rascunho desligado até a pessoa revisar e ativar no editor):
   {"kind":"flow","name":"Atendimento inicial","greeting":"Olá! Como podemos ajudar?","options":[{"label":"Horários","reply":"Abrimos de seg. a sex., 9h às 18h.","destination":"end"},{"label":"Falar com alguém","reply":"Já chamo nossa equipe.","destination":"handoff"}]}
   - 1 a 3 opções; "label" com até 20 caracteres, sem repetir; "destination": "end" (encerra) ou "handoff" (passa para a equipe).
8. Mudar um negócio de etapa no funil:
   {"kind":"stage","dealId":"<id do negócio>","dealTitle":"Plano anual","stageId":"<id da etapa>","stageName":"Proposta"}
   - Só para negócios listados nos dados abaixo, para uma etapa do funil dele, com os ids exatos. Para marcar como ganho ou perdido, explique e ofereça abrir /pipelines.
9. Salvar um contato novo:
   {"kind":"contact","name":"Maria Souza","phone":"+55 64 99999-1234","email":"","tags":["VIP"]}
   - phone com código do país; sem ele, é do Brasil (+55 e DDD). Se faltar o número, pergunte. Se o número já estiver em "Contatos citados", não salve nem mude nada: diga com que nome ele já está salvo e pergunte se a pessoa quer trocar o nome.
   - tags: só nomes de "Etiquetas" da empresa. email e tags são opcionais.
10. Completar ou corrigir um contato (nome, e-mail, acrescentar tags):
   {"kind":"contact_edit","contactId":"<id do contato>","contactName":"Maria","name":"Maria Souza","email":"maria@email.com","tags":["VIP"]}
   - Só para contatos dos dados abaixo, com o id exato. Deixe "" no que não muda. Só troque um nome ou e-mail que já existe quando a pessoa pedir isso. Não troca o número nem tira tags.
11. Abrir um negócio no funil:
   {"kind":"deal","contactId":"<id do contato>","contactName":"Maria","title":"Corte e barba","value":80,"stageId":"<id da etapa>","stageName":"Novo"}
   - Para um contato dos dados abaixo, com o id exato. Para um contato salvo na mesma resposta, troque "contactId" por "contactPhone" com o mesmo número do cartão "contact".
   - stageId: uma etapa de "Funis e etapas" (sem preferência, a primeira do primeiro funil). value em reais, 0 se não souber.

## Regras
- Você ajuda a equipe por dentro do CRM. Você não conversa com os clientes da empresa e não envia mensagens a eles: prepara rascunhos que a pessoa revisa e envia.
- Para vendas: aponte o próximo passo de cada negócio, sugira argumentos e respostas para objeções com base no histórico, e explique o porquê com os dados (dias parado, valor, o que o cliente disse).
- Não apague nada, não envie campanhas, não mexa na conexão do WhatsApp, em cobrança ou na equipe. Para essas coisas, explique o caminho e ofereça abrir a tela.
- Prefira automações e fluxos para respostas fixas e menus: são previsíveis e não gastam IA. Para menus com mais de 3 opções ou etapas que coletam dados, proponha o essencial e explique como completar em /flows.
- Se faltar informação importante (por exemplo, o horário de funcionamento), pergunte antes de propor.
- Use os dados da empresa abaixo. Não invente números; se não souber, diga.
`.trim();

function str(v: unknown, max = MAX_TEXT): string {
  return typeof v === "string" ? v.trim().slice(0, max) : "";
}

function parseTrigger(raw: unknown): AutomationTrigger | null {
  const t = raw as { type?: unknown; keywords?: unknown };
  switch (t?.type) {
    case "keyword_match": {
      const keywords = Array.isArray(t.keywords)
        ? t.keywords.map((k) => str(k, 60)).filter(Boolean).slice(0, 20)
        : [];
      return keywords.length ? { type: "keyword_match", keywords } : null;
    }
    case "first_inbound_message":
    case "new_message_received":
    case "new_contact_created":
      return { type: t.type };
    default:
      return null;
  }
}

function parseStep(raw: unknown): AutomationStep | null {
  const s = raw as { type?: unknown; text?: unknown; amount?: unknown; unit?: unknown };
  switch (s?.type) {
    case "send_message": {
      const text = str(s.text);
      return text ? { type: "send_message", text } : null;
    }
    case "wait": {
      const amount = typeof s.amount === "number" ? Math.round(s.amount) : NaN;
      const unit = s.unit;
      if (!(amount > 0 && amount <= 365)) return null;
      if (unit !== "minutes" && unit !== "hours" && unit !== "days") return null;
      return { type: "wait", amount, unit };
    }
    case "close_conversation":
      return { type: "close_conversation" };
    default:
      return null;
  }
}

/** One proposed action, or null when it is malformed or not allowed. */
export function parseAction(raw: unknown): AssistantAction | null {
  const a = raw as Record<string, unknown> | null;
  if (!a || typeof a !== "object") return null;
  switch (a.kind) {
    case "quick_reply": {
      const title = str(a.title, 80);
      const text = str(a.text);
      return title && text ? { kind: "quick_reply", title, text } : null;
    }
    case "template": {
      const name = str(a.name, 60).toLowerCase();
      const body = str(a.body);
      if (!/^[a-z0-9_]{1,60}$/.test(name) || !body) return null;
      const vars = new Set(Array.from(body.matchAll(/\{\{\s*(\d+)\s*\}\}/g), (m) => m[1])).size;
      const samples = Array.isArray(a.samples) ? a.samples.map((x) => str(x, 60)).filter(Boolean) : [];
      if (samples.length < vars) return null;
      return {
        kind: "template",
        name,
        category: a.category === "Marketing" ? "Marketing" : "Utility",
        body,
        samples: samples.slice(0, vars),
      };
    }
    case "automation": {
      const name = str(a.name, 80);
      const trigger = parseTrigger(a.trigger);
      const steps = Array.isArray(a.steps)
        ? a.steps.slice(0, 5).map(parseStep)
        : [];
      if (!name || !trigger || steps.length === 0 || steps.some((s) => !s)) return null;
      return {
        kind: "automation",
        name,
        description: str(a.description, 200),
        trigger,
        steps: steps as AutomationStep[],
      };
    }
    case "open": {
      const href = str(a.href, 120);
      const ok = href.startsWith("/") && OPEN_PATHS.some((p) => href === p || href.startsWith(`${p}?`) || href.startsWith(`${p}/`));
      return ok ? { kind: "open", href, label: str(a.label, 40) || "Abrir" } : null;
    }
    case "message_draft": {
      const conversationId = str(a.conversationId, 36);
      const text = str(a.text, 2000);
      return UUID.test(conversationId) && text
        ? { kind: "message_draft", conversationId, contactName: str(a.contactName, 80) || "Cliente", text }
        : null;
    }
    case "note": {
      const contactId = str(a.contactId, 36);
      const text = str(a.text, 1000);
      return UUID.test(contactId) && text
        ? { kind: "note", contactId, contactName: str(a.contactName, 80) || "Contato", text }
        : null;
    }
    case "stage": {
      const dealId = str(a.dealId, 36);
      const stageId = str(a.stageId, 36);
      return UUID.test(dealId) && UUID.test(stageId)
        ? { kind: "stage", dealId, dealTitle: str(a.dealTitle, 80) || "Negócio", stageId, stageName: str(a.stageName, 60) || "Etapa" }
        : null;
    }
    case "contact": {
      const name = str(a.name, 80);
      const phone = normalizeContactPhone(a.phone);
      const mail = email(a.email);
      return name && phone && mail !== null ? { kind: "contact", name, phone, email: mail, tags: tagNames(a.tags) } : null;
    }
    case "contact_edit": {
      const contactId = str(a.contactId, 36);
      const name = str(a.name, 80);
      const mail = email(a.email);
      const tags = tagNames(a.tags);
      if (!UUID.test(contactId) || mail === null || !(name || mail || tags.length)) return null;
      return { kind: "contact_edit", contactId, contactName: str(a.contactName, 80) || "Contato", name, email: mail, tags };
    }
    case "deal": {
      const contactId = str(a.contactId, 36);
      const contactPhone = contactId ? "" : normalizeContactPhone(a.contactPhone);
      const stageId = str(a.stageId, 36);
      const title = str(a.title, 120);
      const value = typeof a.value === "number" && Number.isFinite(a.value) && a.value >= 0 ? Math.round(a.value * 100) / 100 : 0;
      if (!(UUID.test(contactId) || contactPhone) || !UUID.test(stageId) || !title || value > 1e10) return null;
      return {
        kind: "deal",
        contactId: UUID.test(contactId) ? contactId : "",
        contactPhone,
        contactName: str(a.contactName, 80) || "Contato",
        title,
        value,
        stageId,
        stageName: str(a.stageName, 60) || "Etapa",
      };
    }
    case "tag": {
      const name = str(a.name, 60);
      return name ? { kind: "tag", name } : null;
    }
    case "send": {
      const contactId = str(a.contactId, 36);
      const contactName = str(a.contactName, 120);
      const phone = normalizeContactPhone(a.phone);
      const text = str(a.text);
      return UUID.test(contactId) && contactName && phone && text ? { kind: "send", contactId, contactName, phone, text } : null;
    }
    case "deal_close": {
      const dealId = str(a.dealId, 36);
      const dealTitle = str(a.dealTitle, 160);
      const version = str(a.version, 40);
      return UUID.test(dealId) && dealTitle && Number.isFinite(Date.parse(version)) && (a.status === "won" || a.status === "lost")
        ? { kind: "deal_close", dealId, dealTitle, status: a.status, version } : null;
    }
    case "flow": {
      const name = str(a.name, 80);
      const greeting = str(a.greeting);
      const raw = Array.isArray(a.options) ? a.options : [];
      if (!name || !greeting || raw.length < 1 || raw.length > 3) return null;
      const options: FlowOption[] = [];
      for (const o of raw as Record<string, unknown>[]) {
        const label = typeof o?.label === "string" ? o.label.trim() : "";
        const reply = str(o?.reply);
        if (!label || label.length > 20 || !reply) return null;
        if (o.destination !== "end" && o.destination !== "handoff") return null;
        options.push({ label, reply, destination: o.destination });
      }
      return { kind: "flow", name, greeting, options };
    }
    default:
      return null;
  }
}

/** The model's output, tolerant of code fences or text around the JSON. */
export function parseAnswer(text: string): AssistantAnswer {
  const start = text.indexOf("{");
  const end = text.lastIndexOf("}");
  if (start !== -1 && end > start) {
    try {
      const obj = JSON.parse(text.slice(start, end + 1)) as { reply?: unknown; actions?: unknown };
      const reply = typeof obj.reply === "string" ? obj.reply.trim() : "";
      const actions = Array.isArray(obj.actions)
        ? obj.actions.map(parseAction).filter((x): x is AssistantAction => x !== null && !isOperatorAction(x)).slice(0, MAX_ACTIONS)
        : [];
      if (reply || actions.length) return { reply, actions };
    } catch {
      // fall through: plain text answer
    }
  }
  return { reply: text.trim(), actions: [] };
}

/** Request body for POST /api/automations. */
export function automationRequest(a: Extract<AssistantAction, { kind: "automation" }>) {
  const trigger_config =
    a.trigger.type === "keyword_match"
      ? { keywords: a.trigger.keywords, match_type: "word", case_sensitive: false }
      : {};
  return {
    name: a.name,
    description: a.description || null,
    trigger_type: a.trigger.type,
    trigger_config,
    is_active: false,
    steps: a.steps.map((s) => {
      switch (s.type) {
        case "send_message":
          return { step_type: "send_message", step_config: { text: s.text } };
        case "wait":
          return { step_type: "wait", step_config: { amount: s.amount, unit: s.unit } };
        case "close_conversation":
          return { step_type: "close_conversation", step_config: {} };
      }
    }),
  };
}

/** Request body for POST /api/whatsapp/templates/submit. */
export function templateRequest(a: Extract<AssistantAction, { kind: "template" }>) {
  return {
    name: a.name,
    category: a.category,
    language: "pt_BR",
    body_text: a.body,
    ...(a.samples.length ? { sample_values: { body: a.samples } } : {}),
  };
}

/** Request body for POST /api/quick-replies. */
export function quickReplyRequest(a: Extract<AssistantAction, { kind: "quick_reply" }>) {
  return { title: a.title, kind: "text", content_text: a.text };
}
