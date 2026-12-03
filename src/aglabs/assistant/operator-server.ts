import { createHmac, randomUUID, timingSafeEqual } from 'node:crypto';
import type { SupabaseClient } from '@supabase/supabase-js';
import { findExistingContact, isUniqueViolation } from '@/lib/contacts/dedupe';
import { SendMessageError, sendMessageToConversation } from '@/lib/whatsapp/send-message';
import { hasMinRole, type AccountRole } from '@/lib/auth/roles';
import { supabaseAdmin } from '@/lib/ai/admin-client';
import { checkRateLimit, RATE_LIMITS } from '@/lib/rate-limit';
import { lookupContacts, lookupTerms } from './lookup';
import { foldReference, isReference, parseOperation, type Operation } from './operator-intent';
import { normalizeContactPhone, parseAction, isOperatorAction, type OperatorAction, type ChatTurn } from './protocol';

type Actor = { accountId: string; userId: string; role: AccountRole; supabase: SupabaseClient };
type Ticket = { id: string; expiry: number; auto: boolean; signature: string };

function signature(actor: Actor, action: OperatorAction, ticket: Omit<Ticket, 'signature'>) {
  const secret = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!secret) throw new Error('Missing server signing key');
  return createHmac('sha256', secret).update(JSON.stringify([
    'tom-operator/v1', actor.accountId, actor.userId, ticket.id, ticket.expiry, ticket.auto, action,
  ])).digest('hex');
}

export function verifyOperation(actor: Actor, id: string, action: OperatorAction, raw: unknown, automatic: boolean) {
  const t = raw as Partial<Ticket> | null;
  if (!t || t.id !== id || typeof t.expiry !== 'number' || !Number.isSafeInteger(t.expiry) || t.expiry <= Date.now() ||
    typeof t.auto !== 'boolean' || (automatic && !t.auto) || typeof t.signature !== 'string' || !/^[0-9a-f]{64}$/.test(t.signature)) return false;
  const expected = signature(actor, action, { id, expiry: t.expiry, auto: t.auto });
  return timingSafeEqual(Buffer.from(expected, 'hex'), Buffer.from(t.signature, 'hex'));
}

export async function automaticAllowed(actor: Actor, kind: OperatorAction['kind']) {
  const { data, error } = await actor.supabase.from('aglabs_assistant').select('autonomy, auto_send, auto_close_deal')
    .eq('account_id', actor.accountId).maybeSingle();
  if (error) return false;
  if (kind === 'tag') return data?.autonomy !== 'ask';
  return (kind === 'send' ? data?.auto_send : data?.auto_close_deal) === true;
}

function card(actor: Actor, input: OperatorAction, reply: string, auto: boolean) {
  const action = parseAction(input);
  if (!action || !isOperatorAction(action)) return { reply: 'Não consegui preparar esta ação.', actions: [] };
  const ticket = { id: randomUUID(), expiry: Date.now() + 30 * 60_000, auto };
  return { reply, actions: [action], operator: { ...ticket, signature: signature(actor, action, ticket) } };
}

function canUse(actor: Actor, kind: OperatorAction['kind']) {
  return hasMinRole(actor.role, kind === 'tag' ? 'admin' : 'agent');
}

type Contact = { id: string; phone: string; name?: string | null };
async function exactContact(actor: Actor, reference: string): Promise<{ contact?: Contact; ambiguous?: boolean }> {
  const phone = normalizeContactPhone(reference);
  if (phone) {
    const row = await findExistingContact(actor.supabase, actor.accountId, phone);
    // Do not use phone variants for authorization: the requested number must match.
    return row && normalizeContactPhone(row.phone) === phone ? { contact: row } : {};
  }
  const key = foldReference(reference);
  if (!key || key.length > 120 || !/^[\p{L}\p{N} .'-]+$/u.test(key)) return {};
  // Fuzzy SQL prefilter only. Exact normalized full name or first name is
  // required below, and ambiguity/truncation fails closed.
  const anchor = key.split(' ')[0].replace(/[aeiouc]/g, '_');
  const { data, error } = await actor.supabase.from('contacts').select('id, name, phone').eq('account_id', actor.accountId)
    .ilike('name', `${anchor}%`).limit(101);
  if (error) throw error;
  if ((data?.length ?? 0) > 100) return { ambiguous: true };
  const matches = (data ?? []).filter(({ name }) => {
    const n = foldReference(name ?? '');
    return n === key || (!key.includes(' ') && n.split(' ')[0] === key);
  });
  return matches.length > 1 ? { ambiguous: true } : { contact: matches[0] };
}

async function lastReference(actor: Actor, turns: ChatTurn[]) {
  for (const t of turns.slice(0, -1).reverse()) {
    if (t.role !== 'user') continue;
    const operation = parseOperation(t.content);
    if (operation?.kind === 'tag') continue;
    if (operation?.who && !isReference(operation.who)) return exactContact(actor, operation.who);
    if (operation) continue;
    const terms = lookupTerms([t]);
    const quoted = foldReference(t.content.split(':')[0]);
    const found = await lookupContacts(actor.supabase, actor.accountId, terms);
    const named = found.filter((c) => c.name && (` ${quoted.replace(/[^\p{L}\p{N} ]/gu, ' ')} `).includes(` ${foldReference(c.name)} `));
    if (named.length > 1) return { ambiguous: true };
    if (named[0]?.name) return exactContact(actor, named[0].name);
    const phones = [...new Set(Array.from(t.content.matchAll(/\+?\d[\d ().-]{8,}\d/g), (m) => normalizeContactPhone(m[0])).filter(Boolean))];
    if (phones.length > 1) return { ambiguous: true };
    if (phones[0]) return exactContact(actor, phones[0]);
    const firsts = new Set(found.map((c) => foldReference(c.name ?? '').split(' ')[0]).filter((name) => name && terms.words.includes(name)));
    if (firsts.size > 1) return { ambiguous: true };
    const first = firsts.values().next().value;
    if (first) return exactContact(actor, first);
  }
  return {};
}

export async function prepareOperation(actor: Actor, op: Operation, turns: ChatTurn[], compose?: (instruction: string) => Promise<string>) {
  const message = (reply: string) => ({ reply, actions: [] });
  if (!canUse(actor, op.kind)) return message(op.kind === 'tag' && actor.role !== 'viewer'
    ? 'Só um administrador pode criar tags.' : 'Seu acesso é somente para leitura.');
  const auto = await automaticAllowed(actor, op.kind);
  if (op.kind === 'tag') {
    return card(actor, op, auto ? 'Vou salvar essa tag, ou usar a que já existe.' : 'Confira o nome da tag antes de salvar.', auto);
  }
  const needsContact = op.kind === 'send' || !!op.who || !op.title;
  const target = !needsContact ? {} : isReference(op.who) ? await lastReference(actor, turns) : await exactContact(actor, op.who);
  if (target.ambiguous) return message('Pode me passar o telefone ou o nome completo? Encontrei mais de um contato com essa referência.');
  if (needsContact && !target.contact) return message('Não identifiquei o contato. Me passe o nome completo ou o número salvo no CRM.');
  if (op.kind === 'send') {
    const contact = target.contact!;
    const phone = normalizeContactPhone(contact.phone);
    if (!phone) return message('Esse contato não tem um telefone válido para envio pelo Tom.');
    const text = op.compose && compose ? (await compose(op.compose)).trim() : op.text;
    // A generated text never auto-sends: only literal user-authored text can.
    const sendNow = auto && !op.compose;
    if (!text || text.length > 1024) return message(`Qual é o texto exato? Escreva “Envie para ${phone}: [mensagem]” (até 1.024 caracteres).`);
    return card(actor, { kind: 'send', text, contactId: contact.id, contactName: contact.name || phone, phone },
      sendNow ? 'Vou enviar a mensagem abaixo.' : 'Confira o destinatário e o texto antes de enviar.', sendNow);
  }
  let query = actor.supabase.from('deals').select('id, title, updated_at').eq('account_id', actor.accountId).eq('status', 'open');
  if (target.contact) query = query.eq('contact_id', target.contact.id);
  if (op.title) query = query.ilike('title', op.title.replace(/[\\%_]/g, '\\$&'));
  const { data, error } = await query.limit(2);
  if (error) throw error;
  if (data?.length !== 1) return message(data?.length ? 'Há mais de um negócio possível. Informe o título exato e o contato.' : 'Não encontrei um negócio aberto com essa referência.');
  const d = data[0];
  return card(actor, { kind: 'deal_close', dealId: d.id, dealTitle: d.title, status: op.status, version: d.updated_at },
    auto ? 'Vou atualizar o resultado do negócio.' : 'Confira o negócio e o resultado antes de marcar.', auto);
}

async function conversationForContact(actor: Actor, contactId: string) {
  const read = () => actor.supabase.from('conversations').select('id').eq('account_id', actor.accountId).eq('contact_id', contactId).maybeSingle();
  const existing = await read();
  if (existing.error) throw existing.error;
  if (existing.data) return existing.data.id as string;
  const { data, error } = await actor.supabase.from('conversations').insert({ account_id: actor.accountId, user_id: actor.userId, contact_id: contactId }).select('id').single();
  if (error && isUniqueViolation(error)) {
    const raced = await read();
    if (raced.data) return raced.data.id as string;
  }
  if (error) throw error;
  return data.id as string;
}

export async function applyOperation(actor: Actor, id: string, action: OperatorAction, ticket: unknown, automatic: boolean): Promise<{ status?: number; error?: string; href?: string; undone?: boolean }> {
  if (!canUse(actor, action.kind)) return { status: 403, error: 'Seu acesso não permite esta ação.' };
  if (!verifyOperation(actor, id, action, ticket, automatic)) return { status: 422, error: 'Esta confirmação expirou ou não é válida. Peça novamente ao Tom.' };
  if (automatic && !(await automaticAllowed(actor, action.kind))) return { status: 422, error: 'A permissão mudou. Confirme manualmente.' };
  const db = supabaseAdmin();
  if (action.kind !== 'send') {
    const { data, error } = await db.rpc('aglabs_apply_tom_operation', {
      p_id: id, p_account_id: actor.accountId, p_user_id: actor.userId, p_kind: action.kind, p_item: action,
    });
    if (error) throw error;
    if (data?.error) return { status: 422, error: data.error === 'changed' ? 'O negócio mudou. Confira o Funil e peça novamente.' : 'Não consegui aplicar esta ação.' };
    return data ?? {};
  }
  const { accountId, userId } = actor;
  const limit = checkRateLimit(`send:${userId}`, RATE_LIMITS.send);
  if (!limit.success) return { status: 429, error: 'Limite de envio atingido. Aguarde um pouco.' };
  const { data: target, error: targetError } = await actor.supabase.from('contacts').select('phone').eq('account_id', accountId).eq('id', action.contactId).maybeSingle();
  if (targetError) throw targetError;
  if (!target || normalizeContactPhone(target.phone) !== action.phone) return { status: 422, error: 'O telefone mudou ou o contato não está mais disponível. Peça novamente.' };
  const claim = await db.from('aglabs_assistant_actions').insert({ id, account_id: accountId, user_id: userId, kind: 'send', status: 'running' });
  if (claim.error) {
    if (!isUniqueViolation(claim.error)) throw claim.error;
    const prior = await db.from('aglabs_assistant_actions').select('status, href').eq('id', id).eq('account_id', accountId).eq('user_id', userId).eq('kind', 'send').maybeSingle();
    if (prior.error) throw prior.error;
    if (prior.data?.status === 'done') return { href: prior.data.href };
    return { status: 422, error: 'O resultado do envio anterior está incerto. Confira a conversa; este cartão não reenvia a mensagem.' };
  }
  try {
    const conversationId = await conversationForContact(actor, action.contactId);
    await sendMessageToConversation(actor.supabase, accountId, {
      conversationId, messageType: 'text', contentText: action.text, senderId: userId,
      expectedRecipient: { contactId: action.contactId, phone: action.phone.slice(1) },
    });
    const href = `/inbox?c=${conversationId}`;
    const saved = await db.from('aglabs_assistant_actions').update({ status: 'done', href }).eq('id', id).eq('account_id', accountId);
    if (saved.error) throw saved.error;
    return { href };
  } catch (error) {
    // A provider timeout or failed local write may follow an accepted send.
    // Never release the claim or retry the delivery automatically.
    if (!(error instanceof SendMessageError)) console.error('[tom/operator] could not confirm send');
    return { status: 422, error: error instanceof SendMessageError && error.status < 500
      ? `${error.message} Confira a conversa antes de pedir outro envio.`
      : 'Não consegui confirmar a entrega. Confira a conversa; este cartão não reenvia a mensagem.' };
  }
}
