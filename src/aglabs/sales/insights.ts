// AG LABS: commercial insights for the assistant (#47). Pure functions
// over rows the account can already read: what deserves attention today
// and why. No AI here, so the briefing is instant, free and testable;
// the assistant gets the same facts to reason and write on top of them.

export interface DealRow {
  id: string;
  title: string;
  value: number;
  currency: string | null;
  status: "open" | "won" | "lost";
  stage: { name: string; position: number; total: number } | null;
  contact: { id: string; name: string | null; phone: string | null } | null;
  conversationId: string | null;
  createdAt: string;
  updatedAt: string;
  closedAt: string | null;
  expectedCloseDate: string | null;
}

export interface ConversationRow {
  id: string;
  contact: { id: string; name: string | null; phone: string | null } | null;
  status: string;
  lastMessageText: string | null;
  lastMessageAt: string | null;
  lastInboundAt: string | null;
  lastReplyAt: string | null;
}

export interface InsightInput {
  now: Date;
  deals: DealRow[];
  stalledDeals?: DealRow[];
  conversations: ConversationRow[];
  /** Conversations whose customer recently showed buying intent. */
  intentConversationIds: string[];
}

export type Heat = "quente" | "morno" | "frio";

export interface StalledDeal {
  dealId: string;
  title: string;
  value: number;
  currency: string | null;
  contactId: string | null;
  contactName: string;
  conversationId: string | null;
  stage: string | null;
  idleDays: number;
  next: string;
}

/** An open deal Tom may move between stages of its pipeline (#47). */
export interface OpenDeal {
  dealId: string;
  title: string;
  contactName: string;
  pipelineId: string;
  stage: string | null;
}

export interface PipelineStages {
  id: string;
  name: string;
  /** In board order. */
  stages: { id: string; name: string }[];
}

export interface FollowUp {
  conversationId: string;
  contactId: string | null;
  contactName: string;
  silentDays: number;
  lastMessage: string | null;
  openValue: number;
}

export interface Lead {
  contactId: string;
  contactName: string;
  conversationId: string | null;
  score: number;
  heat: Heat;
  reasons: string[];
}

export interface Reactivation {
  contactId: string;
  contactName: string;
  conversationId: string | null;
  wonValue: number;
  quietDays: number;
}

export interface SalesStats {
  windowDays: number;
  won: number;
  wonValue: number;
  lost: number;
  winRate: number | null;
  avgDaysToWin: number | null;
  openDeals: number;
  openValue: number;
  /** Stage holding most stalled deals: the bottleneck. */
  bottleneck: { stage: string; deals: number } | null;
  /** Stages where lost deals were sitting when lost. */
  lostAt: { stage: string; deals: number }[];
  currency: string | null;
}

export interface Insights {
  awaitingReply: number;
  stalledCount: number;
  stalled: StalledDeal[];
  followUps: FollowUp[];
  leads: Lead[];
  reactivation: Reactivation[];
  stats: SalesStats;
  /** Filled by loadInsights: the most recently touched open deals and the pipelines' stages. */
  openDeals?: OpenDeal[];
  pipelines?: PipelineStages[];
}

/** Open deals listed to Tom for stage moves. */
export const OPEN_DEALS_LISTED = 15;

/** Deals untouched for longer than this are stalled (Antonio's example: 3 days). */
export const STALLED_DAYS = 3;
/** We spoke last and the customer went quiet for this long: follow up. */
export const FOLLOW_UP_DAYS = 2;
/** Older than this, a silent conversation is no longer a follow-up. */
export const FOLLOW_UP_MAX_DAYS = 30;
/** Customers quiet for this long are worth reactivating. */
export const REACTIVATE_DAYS = 60;
export const WINDOW_DAYS = 90;
export const INSIGHT_LIST_SIZE = 5;

const DAY = 86_400_000;
const ms = (iso: string | null | undefined) => (iso ? new Date(iso).getTime() : NaN);
const daysSince = (now: Date, iso: string | null | undefined) => Math.floor((now.getTime() - ms(iso)) / DAY);
const nameOf = (c: { name: string | null; phone: string | null } | null) => c?.name?.trim() || c?.phone || "Contato sem nome";

/** Words that usually mean someone wants to buy (pt-BR). */
export const INTENT_WORDS = [
  "preço",
  "preco",
  "valor",
  "quanto custa",
  "orçamento",
  "orcamento",
  "comprar",
  "contratar",
  "fechar",
  "pagamento",
  "pix",
  "parcel",
  "disponível",
  "disponivel",
  "agendar",
  "horário",
];

function awaitingUs(c: ConversationRow): boolean {
  if (c.status === "closed" || !c.lastInboundAt) return false;
  return !c.lastReplyAt || ms(c.lastReplyAt) < ms(c.lastInboundAt);
}

function weSpokeLast(c: ConversationRow): boolean {
  if (!c.lastReplyAt) return false;
  return !c.lastInboundAt || ms(c.lastReplyAt) > ms(c.lastInboundAt);
}

export function computeInsights({ now, deals, conversations, intentConversationIds, stalledDeals }: InsightInput): Insights {
  const convById = new Map(conversations.map((c) => [c.id, c]));
  const latestConvByContact = new Map<string, ConversationRow>();
  for (const c of conversations) {
    if (!c.contact) continue;
    const prev = latestConvByContact.get(c.contact.id);
    if (!prev || ms(c.lastMessageAt) > ms(prev.lastMessageAt)) latestConvByContact.set(c.contact.id, c);
  }
  const convOf = (d: DealRow) =>
    (d.conversationId && convById.get(d.conversationId)) || (d.contact && latestConvByContact.get(d.contact.id)) || null;

  const open = deals.filter((d) => d.status === "open");
  const currency = open[0]?.currency ?? deals[0]?.currency ?? null;

  // Stalled deals, most valuable first, then the longest idle.
  const stalledAll = (stalledDeals ?? open)
    .map((d) => ({ d, idle: daysSince(now, d.updatedAt) }))
    .filter((x) => x.idle >= STALLED_DAYS);
  const stalled: StalledDeal[] = stalledAll
    .sort((a, b) => b.d.value - a.d.value || ms(a.d.updatedAt) - ms(b.d.updatedAt))
    .slice(0, INSIGHT_LIST_SIZE)
    .map(({ d, idle }) => {
      const conv = convOf(d);
      let next = "Mandar uma mensagem para retomar a conversa";
      if (conv && awaitingUs(conv)) next = "Responder o cliente, que está esperando";
      else if (conv && weSpokeLast(conv)) next = "Fazer um follow-up: o cliente não respondeu";
      else if (d.expectedCloseDate && ms(d.expectedCloseDate) < now.getTime()) next = "Atualizar a previsão de fechamento, que já passou";
      return {
        dealId: d.id,
        title: d.title,
        value: d.value,
        currency: d.currency,
        contactId: d.contact?.id ?? null,
        contactName: nameOf(d.contact),
        conversationId: conv?.id ?? null,
        stage: d.stage?.name ?? null,
        idleDays: idle,
        next,
      };
    });

  // Customers who stopped answering after our last message.
  const openValueByContact = new Map<string, number>();
  for (const d of open) if (d.contact) openValueByContact.set(d.contact.id, (openValueByContact.get(d.contact.id) ?? 0) + d.value);
  const followUps: FollowUp[] = conversations
    .filter((c) => c.status !== "closed" && weSpokeLast(c))
    .map((c) => ({ c, silent: daysSince(now, c.lastReplyAt) }))
    .filter((x) => x.silent >= FOLLOW_UP_DAYS && x.silent <= FOLLOW_UP_MAX_DAYS)
    .map(({ c, silent }) => ({
      conversationId: c.id,
      contactId: c.contact?.id ?? null,
      contactName: nameOf(c.contact),
      silentDays: silent,
      lastMessage: c.lastMessageText,
      openValue: (c.contact && openValueByContact.get(c.contact.id)) || 0,
    }))
    .sort((a, b) => b.openValue - a.openValue || a.silentDays - b.silentDays)
    .slice(0, INSIGHT_LIST_SIZE);

  // Lead qualification: simple, explainable signals.
  const intent = new Set(intentConversationIds);
  const maxValue = Math.max(0, ...open.map((d) => d.value));
  const candidates = new Map<string, { name: string; conv: ConversationRow | null; deals: DealRow[] }>();
  for (const c of conversations) {
    if (!c.contact || c.status === "closed" || daysSince(now, c.lastInboundAt) > 14) continue;
    candidates.set(c.contact.id, { name: nameOf(c.contact), conv: latestConvByContact.get(c.contact.id) ?? c, deals: [] });
  }
  for (const d of open) {
    if (!d.contact) continue;
    const entry = candidates.get(d.contact.id) ?? { name: nameOf(d.contact), conv: convOf(d), deals: [] };
    entry.deals.push(d);
    candidates.set(d.contact.id, entry);
  }
  const leads: Lead[] = [];
  for (const [contactId, { name, conv, deals: ds }] of candidates) {
    let score = 0;
    const reasons: string[] = [];
    const inbound = daysSince(now, conv?.lastInboundAt);
    if (inbound <= 2) {
      score += 30;
      reasons.push("falou com a empresa nos últimos 2 dias");
    } else if (inbound <= 7) {
      score += 15;
      reasons.push("falou com a empresa nesta semana");
    }
    if (conv && intent.has(conv.id)) {
      score += 25;
      reasons.push("perguntou preço, pagamento ou disponibilidade");
    }
    const value = ds.reduce((s, d) => s + d.value, 0);
    if (ds.length) {
      score += 15;
      reasons.push("tem negócio aberto no funil");
      if (maxValue > 0 && value >= maxValue * 0.5) {
        score += 10;
        reasons.push("está entre os negócios de maior valor");
      }
      const stage = ds.map((d) => d.stage).find((s) => s && s.total > 1);
      if (stage) {
        const progress = stage.position / (stage.total - 1);
        score += Math.round(progress * 20);
        if (progress >= 0.5) reasons.push(`já está em "${stage.name}"`);
      }
    }
    if (conv && awaitingUs(conv)) {
      score += 5;
      reasons.push("está esperando resposta");
    }
    if (!reasons.length) continue;
    score = Math.min(100, score);
    leads.push({
      contactId,
      contactName: name,
      conversationId: conv?.id ?? null,
      score,
      heat: score >= 60 ? "quente" : score >= 35 ? "morno" : "frio",
      reasons,
    });
  }
  leads.sort((a, b) => b.score - a.score);

  // Former customers gone quiet.
  const wonByContact = new Map<string, { name: string; value: number; last: number }>();
  for (const d of deals) {
    if (d.status !== "won" || !d.contact) continue;
    const prev = wonByContact.get(d.contact.id) ?? { name: nameOf(d.contact), value: 0, last: 0 };
    prev.value += d.value;
    prev.last = Math.max(prev.last, ms(d.closedAt ?? d.updatedAt));
    wonByContact.set(d.contact.id, prev);
  }
  const reactivation: Reactivation[] = [];
  for (const [contactId, w] of wonByContact) {
    if (openValueByContact.has(contactId)) continue;
    const conv = latestConvByContact.get(contactId) ?? null;
    const lastTouch = Math.max(w.last, ms(conv?.lastMessageAt) || 0);
    const quiet = Math.floor((now.getTime() - lastTouch) / DAY);
    if (quiet < REACTIVATE_DAYS) continue;
    reactivation.push({ contactId, contactName: w.name, conversationId: conv?.id ?? null, wonValue: w.value, quietDays: quiet });
  }
  reactivation.sort((a, b) => b.wonValue - a.wonValue);

  // Commercial analysis over the window.
  const since = now.getTime() - WINDOW_DAYS * DAY;
  const closed = deals.filter((d) => d.status !== "open" && ms(d.closedAt ?? d.updatedAt) >= since);
  const won = closed.filter((d) => d.status === "won");
  const lost = closed.filter((d) => d.status === "lost");
  const count = (rows: DealRow[]) => {
    const m = new Map<string, number>();
    for (const d of rows) if (d.stage) m.set(d.stage.name, (m.get(d.stage.name) ?? 0) + 1);
    return [...m.entries()].map(([stage, n]) => ({ stage, deals: n })).sort((a, b) => b.deals - a.deals);
  };
  const cycle = won
    .map((d) => (ms(d.closedAt ?? d.updatedAt) - ms(d.createdAt)) / DAY)
    .filter((n) => Number.isFinite(n) && n >= 0);
  const stats: SalesStats = {
    windowDays: WINDOW_DAYS,
    won: won.length,
    wonValue: won.reduce((s, d) => s + d.value, 0),
    lost: lost.length,
    winRate: closed.length ? Math.round((won.length / closed.length) * 100) : null,
    avgDaysToWin: cycle.length ? Math.round(cycle.reduce((s, n) => s + n, 0) / cycle.length) : null,
    openDeals: open.length,
    openValue: open.reduce((s, d) => s + d.value, 0),
    bottleneck: count(stalledAll.map((x) => x.d))[0] ?? null,
    lostAt: count(lost).slice(0, 3),
    currency,
  };

  return {
    awaitingReply: conversations.filter(awaitingUs).length,
    stalledCount: stalledAll.length,
    stalled,
    followUps,
    leads: leads.slice(0, INSIGHT_LIST_SIZE),
    reactivation: reactivation.slice(0, INSIGHT_LIST_SIZE),
    stats,
  };
}

export function money(value: number, currency: string | null): string {
  try {
    return new Intl.NumberFormat("pt-BR", {
      style: "currency",
      currency: currency || "BRL",
      maximumFractionDigits: 0,
    }).format(value);
  } catch {
    return value.toLocaleString("pt-BR");
  }
}

/** The facts the assistant gets, in plain Portuguese. */
export function insightsForPrompt(i: Insights): string {
  const lines: string[] = ["## Situação comercial (calculada agora pelo CRM)"];
  const c = i.stats.currency;
  lines.push(
    `- Funil: ${i.stats.openDeals} negócios abertos, ${money(i.stats.openValue, c)}. Últimos ${i.stats.windowDays} dias: ${i.stats.won} ganhos (${money(i.stats.wonValue, c)}), ${i.stats.lost} perdidos${i.stats.winRate === null ? "" : `, taxa de conversão ${i.stats.winRate}%`}${i.stats.avgDaysToWin === null ? "" : `, ${i.stats.avgDaysToWin} dias em média até ganhar`}.`
  );
  if (i.stats.bottleneck) lines.push(`- Gargalo: "${i.stats.bottleneck.stage}" tem ${i.stats.bottleneck.deals} negócio(s) parado(s).`);
  if (i.stats.lostAt.length) lines.push(`- Onde se perde: ${i.stats.lostAt.map((x) => `"${x.stage}" (${x.deals})`).join(", ")}.`);
  lines.push(`- Conversas esperando resposta da equipe: ${i.awaitingReply}.`);
  const list = <T,>(title: string, rows: T[], fmt: (r: T) => string) => {
    lines.push(`- ${title}: ${rows.length ? "" : "nenhum"}`);
    for (const r of rows) lines.push(`  - ${fmt(r)}`);
  };
  const ids = (conversationId: string | null, contactId: string | null) =>
    ` [${[conversationId && `conversa ${conversationId}`, contactId && `contato ${contactId}`].filter(Boolean).join("; ")}]`;
  list("Negócios parados", i.stalled, (s) => `${s.contactName}${ids(s.conversationId, s.contactId)}: "${s.title}", ${money(s.value, s.currency)}, etapa ${s.stage ?? "?"}, parado há ${s.idleDays} dias. Próximo passo: ${s.next}.`);
  list("Clientes que pararam de responder", i.followUps, (f) => `${f.contactName}${ids(f.conversationId, f.contactId)}: sem resposta há ${f.silentDays} dias${f.openValue ? `, ${money(f.openValue, c)} em aberto` : ""}. Última mensagem: "${(f.lastMessage ?? "").slice(0, 120)}"`);
  list("Leads mais quentes", i.leads, (l) => `${l.contactName}${ids(l.conversationId, l.contactId)}: ${l.heat} (${l.score}/100): ${l.reasons.join("; ")}`);
  list("Clientes antigos para reativar", i.reactivation, (r) => `${r.contactName}${ids(r.conversationId, r.contactId)}: comprou ${money(r.wonValue, c)}, sem contato há ${r.quietDays} dias`);
  if (i.pipelines?.length) {
    lines.push("- Funis e etapas, em ordem (para abrir um negócio ou mudar de etapa):");
    for (const p of i.pipelines) lines.push(`  - ${p.name}: ${p.stages.map((s) => `"${s.name}" [etapa ${s.id}]`).join(", ")}`);
  }
  if (i.openDeals?.length) {
    const names = new Map((i.pipelines ?? []).map((p) => [p.id, p.name]));
    list("Negócios abertos mais recentes", i.openDeals, (d) => `${d.contactName}: "${d.title}" [negócio ${d.dealId}], funil ${names.get(d.pipelineId) ?? "?"}, etapa ${d.stage ?? "?"}`);
  }
  return lines.join("\n");
}

export interface InsightTargets {
  conversations: Set<string>;
  contacts: Set<string>;
  /** Every stage of the account's funis, for new deals. */
  stages: Set<string>;
  /** Deal id → stage ids it may move to. */
  deals: Map<string, Set<string>>;
}

/** Conversations, contacts and deals the facts mention: the only ones cards may target. */
export function insightTargets(i: Insights): InsightTargets {
  const conversations = new Set<string>();
  const contacts = new Set<string>();
  const deals = new Map<string, Set<string>>();
  for (const r of [...i.stalled, ...i.followUps, ...i.leads, ...i.reactivation]) {
    if (r.conversationId) conversations.add(r.conversationId);
    if (r.contactId) contacts.add(r.contactId);
  }
  const stagesOf = new Map((i.pipelines ?? []).map((p) => [p.id, new Set(p.stages.map((s) => s.id))]));
  const stages = new Set((i.pipelines ?? []).flatMap((p) => p.stages.map((s) => s.id)));
  for (const d of i.openDeals ?? []) {
    const allowed = stagesOf.get(d.pipelineId);
    if (allowed) deals.set(d.dealId, allowed);
  }
  return { conversations, contacts, deals, stages };
}
