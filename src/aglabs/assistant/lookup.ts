// AG LABS: contacts the conversation with Tom mentions. Tom only sees a
// summary of the account, so "salva a Maria" or "abre um negócio pro
// João" needs the contact itself: names and phone numbers in the latest
// turns are looked up here and listed in the prompt with their ids, which
// also lets cards target them.
import type { SupabaseClient } from "@supabase/supabase-js";
import type { ChatTurn } from "./protocol";

export interface FoundContact {
  id: string;
  name: string | null;
  phone: string;
  email: string | null;
  tags: string[];
  conversationId: string | null;
  deals: { id: string; title: string; stage: string | null; pipelineId: string }[];
}

export interface LookupTerms {
  phones: string[];
  words: string[];
}

const MAX_FOUND = 6;
const MAX_WORDS = 10;

// Common words that are never worth a name search.
const STOP = new Set(
  (
    "que com para pra pro pras pros por uma uns umas dos das nos nas num numa pelo pela pelos pelas não sim mas mais menos como " +
    "ele ela eles elas meu minha seu sua nosso nossa esse essa este esta isso isto aqui ali dele dela " +
    "foi ser ter tem tinha está estou são era vai vou pode posso quer quero fazer faz fiz feito " +
    "salva salvar salve cadastra cadastrar cadastre adiciona adicionar adicione coloca colocar coloque " +
    "abre abrir abra cria criar crie muda mudar mude move mover mova atualiza atualizar atualize " +
    "contato contatos cliente clientes negócio negócios negocio negocios funil etapa tag tags etiqueta " +
    "nome email e-mail telefone número numero whatsapp zap valor reais real conversa conversas nota " +
    "obrigado obrigada valeu beleza blz bom boa dia tarde noite olá oi tom hoje amanhã ontem agora"
  ).split(" ")
);

function fold(s: string): string {
  return s.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase();
}

/** Phone numbers and name-like words of the last turns, newest first. */
export function lookupTerms(turns: ChatTurn[]): LookupTerms {
  // Keep earlier named references across short follow-ups, without letting
  // verbose assistant prose crowd the user's names out of the bounded lookup.
  const recent = turns.slice(-16).reverse();
  const prioritized = [...recent.filter((t) => t.role === "user"), ...recent.filter((t) => t.role !== "user")];
  const phones: string[] = [];
  const words: string[] = [];
  for (const t of prioritized) {
    for (const m of t.content.matchAll(/\+?\d[\d\s().-]{6,}\d/g)) {
      const digits = m[0].replace(/\D/g, "");
      if (digits.length >= 8 && digits.length <= 15 && !phones.includes(digits)) phones.push(digits);
    }
    // Ids and links are not names.
    const text = t.content.replace(/[0-9a-f]{8}-[0-9a-f-]{27}/gi, " ").replace(/\S*\/\S*/g, " ");
    for (const w of text.match(/[\p{L}]{3,}/gu) ?? []) {
      const key = fold(w);
      if (STOP.has(key) || STOP.has(w.toLowerCase()) || words.includes(key)) continue;
      words.push(key);
    }
  }
  return { phones: phones.slice(0, 4), words: words.slice(0, MAX_WORDS) };
}

/** LIKE patterns for a name that starts with the word, with or without accents (á, ç). */
export function namePatterns(word: string): string[] {
  const w = word.replace(/[aeiouc]/g, "_");
  return [`${w}%`, `% ${w}%`];
}

function matchScore(name: string | null, phone: string, terms: LookupTerms): number {
  const digits = phone.replace(/\D/g, "");
  let score = 0;
  for (const p of terms.phones) if (digits.slice(-8) === p.slice(-8)) score += 10;
  const tokens = fold(name ?? "").split(/[^a-z0-9]+/).filter(Boolean);
  for (const w of terms.words) if (tokens.some((t) => t.startsWith(w))) score += 1;
  return score;
}

export async function lookupContacts(
  db: SupabaseClient,
  accountId: string,
  terms: LookupTerms
): Promise<FoundContact[]> {
  if (!terms.phones.length && !terms.words.length) return [];
  const filters = [
    ...terms.phones.map((p) => `phone_normalized.like.%${p.slice(-8)}`),
    ...terms.words.flatMap((w) => namePatterns(w).map((pattern) => `name.ilike."${pattern}"`)),
  ];
  const { data, error } = await db
    .from("contacts")
    .select("id, name, phone, email, contact_tags(tags(name))")
    .eq("account_id", accountId)
    .or(filters.join(","))
    .order("updated_at", { ascending: false })
    .limit(100);
  if (error) throw error;

  type Row = { id: string; name: string | null; phone: string; email: string | null; contact_tags: unknown };
  const ranked = ((data ?? []) as Row[])
    .map((r) => ({ r, score: matchScore(r.name, r.phone, terms) }))
    .filter((x) => x.score > 0)
    .sort((a, b) => b.score - a.score)
    .slice(0, MAX_FOUND)
    .map((x) => x.r);
  if (!ranked.length) return [];

  const ids = ranked.map((r) => r.id);
  const [conversations, deals] = await Promise.all([
    db
      .from("conversations")
      .select("id, contact_id")
      .eq("account_id", accountId)
      .in("contact_id", ids)
      .order("last_message_at", { ascending: false, nullsFirst: false }),
    db
      .from("deals")
      .select("id, title, contact_id, pipeline_id, stage:pipeline_stages(name)")
      .eq("account_id", accountId)
      .eq("status", "open")
      .in("contact_id", ids)
      .order("updated_at", { ascending: false })
      .limit(20),
  ]);
  const conversationOf = new Map<string, string>();
  for (const c of conversations.data ?? []) {
    if (!conversationOf.has(c.contact_id as string)) conversationOf.set(c.contact_id as string, c.id as string);
  }
  const one = <T,>(v: T | T[] | null | undefined): T | null => (Array.isArray(v) ? (v[0] ?? null) : (v ?? null));

  return ranked.map((r) => ({
    id: r.id,
    name: r.name?.trim() || null,
    phone: r.phone,
    email: r.email,
    tags: ((r.contact_tags ?? []) as { tags: { name: string } | { name: string }[] | null }[])
      .map((ct) => one(ct.tags)?.name)
      .filter((n): n is string => !!n),
    conversationId: conversationOf.get(r.id) ?? null,
    deals: (deals.data ?? [])
      .filter((d) => d.contact_id === r.id)
      .slice(0, 3)
      .map((d) => ({
        id: d.id as string,
        title: d.title as string,
        stage: one(d.stage as { name: string } | { name: string }[] | null)?.name ?? null,
        pipelineId: d.pipeline_id as string,
      })),
  }));
}

export function lookupForPrompt(found: FoundContact[], terms: LookupTerms): string {
  if (!terms.phones.length && !terms.words.length) return "";
  const lines = ["## Contatos citados na conversa (busca no CRM agora)"];
  if (!found.length) {
    lines.push("- Nenhum contato encontrado com os nomes ou números citados.");
    return lines.join("\n");
  }
  for (const c of found) {
    const ids = [`contato ${c.id}`, c.conversationId && `conversa ${c.conversationId}`].filter(Boolean).join("; ");
    const parts = [
      `${c.name ?? "Sem nome"} [${ids}]`,
      `telefone +${c.phone.replace(/\D/g, "")}`,
      c.email ? `e-mail ${c.email}` : "sem e-mail",
      c.tags.length ? `tags: ${c.tags.join(", ")}` : "sem tags",
    ];
    lines.push(`- ${parts.join("; ")}`);
    for (const d of c.deals) {
      lines.push(`  - Negócio aberto "${d.title}" [negócio ${d.id}], etapa ${d.stage ?? "?"}`);
    }
  }
  return lines.join("\n");
}
