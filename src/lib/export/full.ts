// ============================================================
// Contenido de la exportación completa: una línea JSON por contacto.
//
// Las columnas se nombran una a una. Nada de credenciales, claves ni datos
// técnicos de conexión. Una tabla nueva que cuelgue de un contacto se añade
// aquí o se explica en `NOT_EXPORTED`: `full.db.test.ts` lo comprueba.
// ============================================================

import type { SupabaseClient } from '@supabase/supabase-js';

import { keysetFilter, type Cursor } from '@/lib/api/v1/pagination';
import { transcriptLines } from './transcripts';
import { fetchAllPages, pages } from '@/lib/export/paginate';

const CONTACTS_PER_BATCH = 50;
/** Los primeros de cada chat vienen con él: casi todos caben aquí. */
const MESSAGES_WITH_CHAT = 20;

/** Tablas con datos de un contacto que no van en el archivo, y por qué. */
export const NOT_EXPORTED: Record<string, string> = {
  call_transcript_archive:
    'El texto se une a la sesión. Sin sesión va en without_session. El original queda privado.',
  ai_conversation_state_events: 'registro técnico de pausas de la IA',
  ai_learning_proposals: 'borradores internos de conocimiento',
  ai_reply_dispatches: 'registro técnico de respuestas',
  ai_summary_content_versions: 'contador interno',
  ai_summary_jobs: 'cola de trabajo',
  ai_usage_log: 'consumo, sin contenido',
  automation_logs: 'registro técnico',
  conversation_ads: 'lo que enseña el chat de `attribution_events`, que sí va',
  automation_pending_executions: 'cola de trabajo',
  notifications: 'avisos al equipo; repiten datos que ya van',
};

type Row = Record<string, unknown> & { contact_id: string };

/** Tablas que cuelgan del contacto: campo del archivo, tabla, columnas y orden. */
const RELATED = [
  ['tags', 'contact_tags', 'contact_id, tags(id, name, color)', 'id'],
  [
    'custom_fields',
    'contact_custom_values',
    'contact_id, value, custom_fields(field_name, field_type)',
    'id',
  ],
  [
    'deals',
    'deals',
    'id, contact_id, title, value, currency, status, notes, expected_close_date, closed_at, created_at, updated_at, pipelines(name), pipeline_stages(name)',
    'id',
  ],
  [
    'notes',
    'contact_notes',
    'id, contact_id, user_id, note_text, created_at',
    'id',
  ],
  [
    'tasks',
    'contact_tasks',
    'id, contact_id, title, notes, due_at, completed_at, created_by, assigned_user_id, created_at, updated_at',
    'id',
  ],
  [
    'memory',
    'ai_contact_memory',
    'contact_id, kind, value, source, updated_at, expires_at',
    'kind',
  ],
  [
    'calls',
    'call_sessions',
    'id, contact_id, conversation_id, direction, status, outcome, end_reason, duration_seconds, answered_by, created_at, answered_at, ended_at, transcript:call_transcripts(state, summary_text, received_at)',
    'id',
  ],
  [
    'transcription_consents',
    'call_transcription_consents',
    'id, contact_id, granted, evidence_source, evidence_reference, purpose, recorded_by, recorded_at, valid_until',
    'id',
  ],
  [
    'attribution_events',
    'attribution_events',
    'id, contact_id, source, ad_id, campaign_id, ctwa_clid, headline, source_url, raw, occurred_at',
    'id',
  ],
  [
    'campaigns',
    'broadcast_recipients',
    'id, contact_id, status, sent_at, delivered_at, read_at, replied_at, error_message, created_at, broadcasts(name, template_name)',
    'id',
  ],
  [
    'flows',
    'flow_runs',
    'id, contact_id, status, vars, started_at, ended_at, end_reason, flows(name)',
    'id',
  ],
] as const;

type Related = Record<(typeof RELATED)[number][0], Row[]>;

const OPT_OUT =
  'id, contact_id, phone_normalized, source, created_at, revoked_at';
const MESSAGE =
  '*, reactions:message_reactions(actor_type, actor_id, emoji, created_at)';

export async function campaignNames(
  db: SupabaseClient,
  accountId: string
): Promise<Map<string, string>> {
  const campaigns = await fetchAllPages<{
    id: string;
    external_id: string | null;
    name: string;
  }>((from, to) =>
    db
      .from('ad_campaigns')
      .select('id, external_id, name')
      .eq('account_id', accountId)
      .order('id')
      .range(from, to)
  );
  const names = new Map<string, string>();
  for (const { id, external_id, name } of campaigns) {
    names.set(id, name);
    if (external_id) names.set(external_id, name);
  }
  return names;
}

/**
 * Contactos de la empresa, del más nuevo al más antiguo. Avanza por la última
 * fila leída: los que entren durante la descarga no desplazan a los demás.
 */
export async function* contactBatches<T>(
  db: SupabaseClient,
  accountId: string,
  columns: string,
  size: number,
  contactId?: string
): AsyncGenerator<T[]> {
  let cursor: Cursor | null = null;
  for (;;) {
    let query = db
      .from('contacts')
      .select(columns)
      .eq('account_id', accountId)
      .order('created_at', { ascending: false })
      .order('id', { ascending: false })
      .limit(size);
    if (contactId) query = query.eq('id', contactId);
    const filter = keysetFilter(cursor);
    if (filter) query = query.or(filter);
    const { data, error } = await query;
    if (error) throw error;
    const rows = data as unknown as Array<{ id: string; created_at: string }>;
    if (rows.length === 0) return;
    yield rows as T[];
    if (rows.length < size) return;
    const last = rows[rows.length - 1];
    cursor = { createdAt: last.created_at, id: last.id };
  }
}

/** Con `contactId`, solo esa persona. Sin él, toda la empresa. */
export async function* fullExport(
  db: SupabaseClient,
  accountId: string,
  contactId?: string
): AsyncGenerator<string> {
  const campaigns = await campaignNames(db, accountId);
  for await (const contacts of contactBatches<Record<string, string | null>>(
    db,
    accountId,
    '*',
    CONTACTS_PER_BATCH,
    contactId
  )) {
    yield* contactLines(db, accountId, contacts, campaigns);
  }

  if (contactId) return;
  yield* transcriptLines(db, accountId, { detached: true });
  // Lo que conserva la empresa de contactos que ya borró.
  const [optOuts, deals] = await Promise.all([
    fetchAllPages((from, to) =>
      db
        .from('broadcast_opt_outs')
        .select(OPT_OUT)
        .eq('account_id', accountId)
        .is('contact_id', null)
        .order('id')
        .range(from, to)
    ),
    fetchAllPages((from, to) =>
      db
        .from('deals')
        .select(RELATED[2][2])
        .eq('account_id', accountId)
        .is('contact_id', null)
        .order('id')
        .range(from, to)
    ),
  ]);
  if (optOuts.length > 0 || deals.length > 0) {
    yield `${JSON.stringify({ without_contact: { campaign_opt_outs: optOuts, deals: (deals as unknown as Row[]).map(deal) } })}\n`;
  }
}

async function* contactLines(
  db: SupabaseClient,
  accountId: string,
  contacts: Array<Record<string, string | null>>,
  campaigns: Map<string, string>
): AsyncGenerator<string> {
  const ids = contacts.map((contact) => contact.id as string);
  const phones = contacts
    .map((contact) => contact.phone_normalized)
    .filter(Boolean);

  const [chats, byContact, byPhone, ...related] = await Promise.all([
    fetchAllPages<Row>(
      (from, to) =>
        db
          .from('conversations')
          .select(
            `id, contact_id, status, unread_count, assigned_agent_id, ai_handoff_summary, created_at, updated_at, summary:ai_conversation_summaries(note_text, updated_at), messages(${MESSAGE})`
          )
          .eq('account_id', accountId)
          .in('contact_id', ids)
          .order('id')
          .order('created_at', { referencedTable: 'messages' })
          .order('id', { referencedTable: 'messages' })
          .limit(MESSAGES_WITH_CHAT, { referencedTable: 'messages' })
          .range(from, to) as unknown as PromiseLike<{
          data: Row[] | null;
          error: unknown;
        }>
    ),
    fetchAllPages<Row>((from, to) =>
      db
        .from('broadcast_opt_outs')
        .select(OPT_OUT)
        .in('contact_id', ids)
        .order('id')
        .range(from, to)
    ),
    // Una baja vale también por teléfono: puede ser anterior a esta ficha.
    fetchAllPages<Row>((from, to) =>
      db
        .from('broadcast_opt_outs')
        .select(OPT_OUT)
        .eq('account_id', accountId)
        .in('phone_normalized', phones)
        .order('id')
        .range(from, to)
    ),
    ...RELATED.map(([, table, columns, order]) =>
      fetchAllPages<Row>(
        (from, to) =>
          db
            .from(table)
            .select(columns)
            .match(
              table === 'call_sessions' ||
                table === 'call_transcription_consents'
                ? { account_id: accountId }
                : {}
            )
            .in('contact_id', ids)
            .order(order)
            .order('contact_id')
            .range(from, to) as unknown as PromiseLike<{
            data: Row[] | null;
            error: unknown;
          }>
      )
    ),
  ]);
  const transcripts = await fetchAllPages<Row>((from, to) =>
    db
      .from('call_transcript_archive')
      .select(
        'contact_id, live_session_id, transcript_text, state, received_at'
      )
      .eq('account_id', accountId)
      .in('contact_id', ids)
      .not('live_session_id', 'is', null)
      .order('call_session_id')
      .range(from, to)
  );
  const bySession = new Map(
    transcripts.map((row) => [row.live_session_id, row])
  );
  const grouped = RELATED.map(
    ([name], i) =>
      [name, Map.groupBy(related[i], (row) => row.contact_id)] as const
  );
  const chatOf = new Map(chats.map((chat) => [chat.contact_id, chat]));

  for (const contact of contacts) {
    const id = contact.id as string;
    const own = Object.fromEntries(
      grouped.map(([name, rows]) => [name, rows.get(id) ?? []])
    ) as Related;
    const optOuts = new Map(
      [...byContact, ...byPhone]
        .filter(
          (row) =>
            row.contact_id === id ||
            (row.phone_normalized &&
              row.phone_normalized === contact.phone_normalized)
        )
        .map((row) => [row.id, row])
    );
    const record = {
      contact: {
        id,
        phone: contact.phone,
        wa_user_id: contact.wa_user_id,
        continues_in_contact_id: contact.continues_in_contact_id,
        name: contact.name,
        email: contact.email,
        company: contact.company,
        avatar_url: contact.avatar_url,
        source: contact.source,
        source_ad_id: contact.source_ad_id,
        source_campaign_id: contact.source_campaign_id,
        source_meta: contact.source_meta,
        source_captured_at: contact.source_captured_at,
        created_at: contact.created_at,
        updated_at: contact.updated_at,
      },
      ...own,
      calls: own.calls.map((call) => {
        const archived = bySession.get(call.id);
        if (!archived) return call;
        return {
          ...call,
          transcript: {
            ...(call.transcript as object),
            state: archived.state,
            received_at: archived.received_at,
            transcript_text: archived.transcript_text,
          },
        };
      }),
      tags: own.tags.map((row) => row.tags).filter(Boolean),
      custom_fields: own.custom_fields
        .filter((row) => row.custom_fields)
        .map((row) => ({ ...(row.custom_fields as object), value: row.value })),
      attribution: {
        source: contact.source,
        source_ad_id: contact.source_ad_id,
        source_campaign_id: contact.source_campaign_id,
        origin_campaign_name: contact.source_campaign_id
          ? campaigns.get(contact.source_campaign_id) ||
            contact.source_campaign_id
          : null,
      },
      deals: own.deals.map(deal),
      campaign_opt_outs: [...optOuts.values()],
    };

    // El chat va al final y sus mensajes, a medida que se leen: una
    // conversación larga no tiene que caber entera en memoria.
    const line = JSON.stringify(record).slice(0, -1);
    const chat = chatOf.get(id);
    if (!chat) {
      yield `${line},"conversation":null}\n`;
      continue;
    }
    const { messages, ...conversation } = chat;
    yield `${line},"conversation":${JSON.stringify(conversation).slice(0, -1)},"messages":[`;
    let separator = '';
    for await (const page of chatMessages(
      db,
      chat.id as string,
      messages as unknown[]
    )) {
      yield separator +
        page.map((message) => JSON.stringify(message)).join(',');
      separator = ',';
    }
    yield ']}}\n';
  }
}

async function* chatMessages(
  db: SupabaseClient,
  conversationId: string,
  first: unknown[]
): AsyncGenerator<unknown[]> {
  if (first.length > 0) yield first;
  if (first.length < MESSAGES_WITH_CHAT) return;
  yield* pages<unknown>(
    (from, to) =>
      db
        .from('messages')
        .select(MESSAGE)
        .eq('conversation_id', conversationId)
        .order('created_at')
        .order('id')
        .range(from, to),
    1000,
    first.length
  );
}

function deal({ pipelines, pipeline_stages, ...row }: Row) {
  return {
    ...row,
    pipeline_name: (pipelines as { name?: string } | null)?.name ?? null,
    stage_name: (pipeline_stages as { name?: string } | null)?.name ?? null,
  };
}
