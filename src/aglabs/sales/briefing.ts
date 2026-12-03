// AG LABS: what the assistant says about the day's sales (#47): the list
// on its screen and the one line on Início. Pure, from the insights.
import { money, type Insights } from "./insights";

export interface BriefingItem {
  key: string;
  kind: string;
  who: string;
  what: string;
  conversationId: string | null;
  ask: string;
}

/** The items in priority order: money at risk first, then silence, heat, old customers. */
export function briefingItems(i: Insights): BriefingItem[] {
  const c = i.stats.currency;
  return [
    ...i.stalled.map((s) => ({
      key: `s-${s.dealId}`,
      kind: "Parado",
      who: s.contactName,
      what: `${s.title} · ${money(s.value, s.currency)} · ${s.idleDays} dias`,
      conversationId: s.conversationId,
      ask: `Prepare um follow-up para ${s.contactName} sobre "${s.title}" (parado há ${s.idleDays} dias). Use o histórico e diga o próximo passo.`,
    })),
    ...i.followUps.map((f) => ({
      key: `f-${f.conversationId}`,
      kind: "Sem resposta",
      who: f.contactName,
      what: `${f.silentDays} dias${f.openValue ? ` · ${money(f.openValue, c)} em aberto` : ""}`,
      conversationId: f.conversationId,
      ask: `${f.contactName} parou de responder há ${f.silentDays} dias. Analise o histórico e prepare uma mensagem para retomar.`,
    })),
    ...i.leads
      .filter((l) => l.heat === "quente")
      .map((l) => ({
        key: `l-${l.contactId}`,
        kind: "Lead quente",
        who: l.contactName,
        what: l.reasons[0] ?? "",
        conversationId: l.conversationId,
        ask: `Como avanço com ${l.contactName}? Sugira argumentos e a próxima mensagem.`,
      })),
    ...i.reactivation.map((r) => ({
      key: `r-${r.contactId}`,
      kind: "Reativar",
      who: r.contactName,
      what: `comprou ${money(r.wonValue, c)} · ${r.quietDays} dias sem contato`,
      conversationId: r.conversationId,
      ask: `${r.contactName} é cliente antigo e está há ${r.quietDays} dias sem contato. Prepare uma mensagem de reativação.`,
    })),
  ];
}

export const plural = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;

/** Where each part of the line on Início leads: the screen that acts on it. */
export const SPEECH_HREF = {
  waiting: "/inbox?filter=waiting",
  stalled: "/pipelines",
  briefing: "/assistente?hoje=1",
} as const;

export interface SpeechPart {
  text: string;
  href: string;
}

/** The parts of the assistant's line on Início, at most three, most urgent first. */
export function speechParts(i: Insights): SpeechPart[] {
  const hot = i.leads.filter((l) => l.heat === "quente").length;
  const parts: (SpeechPart | false)[] = [
    i.awaitingReply > 0 && {
      text: plural(i.awaitingReply, "conversa esperando resposta", "conversas esperando resposta"),
      href: SPEECH_HREF.waiting,
    },
    i.stalledCount > 0 && { text: plural(i.stalledCount, "negócio parado", "negócios parados"), href: SPEECH_HREF.stalled },
    i.followUps.length > 0 && {
      text: plural(i.followUps.length, "cliente sem retorno", "clientes sem retorno"),
      href: SPEECH_HREF.briefing,
    },
    hot > 0 && { text: plural(hot, "lead quente", "leads quentes"), href: SPEECH_HREF.briefing },
    i.reactivation.length > 0 && {
      text: plural(i.reactivation.length, "cliente para reativar", "clientes para reativar"),
      href: SPEECH_HREF.briefing,
    },
  ];
  return parts.filter((p): p is SpeechPart => !!p).slice(0, 3);
}

/** The assistant's one line on Início, as a speech bubble. Null when there is nothing to say. */
export function speechText(i: Insights): string | null {
  const shown = speechParts(i).map((p) => p.text);
  if (shown.length === 0) return null;
  const list = shown.length === 1 ? shown[0] : `${shown.slice(0, -1).join(", ")} e ${shown.at(-1)}`;
  return `Hoje tem ${list}.`;
}
