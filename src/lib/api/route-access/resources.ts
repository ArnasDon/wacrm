// Lo que una empresa tiene y una ruta puede recibir por id. Cada función crea
// uno nuevo, para que borrar o cambiar no afecte al caso siguiente.
import { randomUUID } from "node:crypto";

import { Client } from "pg";

import { hashInviteToken } from "@/lib/auth/invitations";
import { encrypt } from "@/lib/whatsapp/encryption";
import { admin, createApiKey, createChat, must, type Company, type Role } from "@/test/db/harness";

type Row = Record<string, unknown>;

export function resourcesOf(company: Company) {
  const { accountId, ownerId } = company;
  /** Texto que solo aparece en los datos de esta empresa. */
  const mark = `marca-${accountId}`;
  const add = async (table: string, row: Row): Promise<string> =>
    (await must(admin.from(table).insert(row).select("id").single())).id as string;
  const own = { account_id: accountId };
  const authored = { ...own, user_id: ownerId };

  const r = {
    company,
    mark,
    userId: (role: Role) => company.members[role].userId,

    async chat() {
      const chat = await createChat(company);
      await must(admin.from("contacts").update({ name: mark }).eq("id", chat.contactId).select("id"));
      await add("messages", {
        conversation_id: chat.conversationId,
        sender_type: "customer",
        content_type: "text",
        content_text: mark,
        status: "delivered",
      });
      return chat;
    },
    contact: async () => (await r.chat()).contactId,
    conversation: async () => (await r.chat()).conversationId,
    async message(fields: Row = {}) {
      return add("messages", {
        conversation_id: await r.conversation(),
        sender_type: "customer",
        content_type: "text",
        content_text: mark,
        status: "delivered",
        message_id: `wamid.${randomUUID()}`,
        ...fields,
      });
    },
    async media() {
      const mediaId = `media-${randomUUID()}`;
      await r.message({ content_type: "image", media_url: `/api/whatsapp/media/${mediaId}` });
      return mediaId;
    },
    tag: () => add("tags", { ...authored, name: `${mark}-${randomUUID()}` }),

    apiKey: async () => {
      await createApiKey(company);
      const rows = await must(
        admin.from("api_keys").select("id").eq("account_id", accountId).order("created_at", { ascending: false }).limit(1),
      );
      return rows[0].id as string;
    },
    async invitation() {
      const token = randomUUID();
      const id = await add("account_invitations", {
        ...own,
        token_hash: hashInviteToken(token),
        role: "agent",
        label: mark,
        created_by_user_id: ownerId,
        expires_at: new Date(Date.now() + 3600_000).toISOString(),
      });
      return { id, token };
    },

    adAccount: () => add("ad_accounts", { ...own, platform: "google", external_id: randomUUID(), name: mark }),
    async adCampaign() {
      const ad_account_id = await r.adAccount();
      return add("ad_campaigns", { ...own, ad_account_id, external_id: randomUUID(), name: mark, is_manual: true });
    },

    async aiConfig() {
      await must(
        admin
          .from("ai_configs")
          .upsert(
            { ...own, provider: "openai", model: "m", api_key: encrypt("sintética"), is_active: true, system_prompt: mark },
            { onConflict: "account_id" },
          )
          .select("account_id"),
      );
    },
    document: () => add("ai_knowledge_documents", { ...own, title: mark, content: mark }),
    async proposal() {
      const conversation_id = await r.conversation();
      return add("ai_learning_proposals", { ...own, conversation_id, source: "agent", title: "Envíos", content: mark });
    },

    async automation(fields: Row = {}) {
      const automation_id = await add("automations", {
        ...authored,
        name: mark,
        trigger_type: "new_message_received",
        is_active: false,
        ...fields,
      });
      await add("automation_steps", {
        automation_id,
        step_type: "send_message",
        step_config: { text: mark },
        position: 0,
      });
      return automation_id;
    },
    async flow() {
      const flow_id = await add("flows", { ...authored, name: mark, trigger_type: "manual" });
      await add("flow_nodes", { flow_id, node_key: "fin", node_type: "end" });
      await add("flow_runs", { ...authored, flow_id, contact_id: await r.contact(), status: "completed" });
      return flow_id;
    },
    quickReply: () => add("quick_replies", { ...authored, title: mark, content_text: mark }),
    trackedLink: () =>
      add("tracked_links", { ...own, slug: randomUUID().slice(0, 12), name: mark, source: "web", whatsapp_number: "51987000000" }),
    template: () =>
      add("message_templates", {
        ...authored,
        name: `t_${randomUUID().replaceAll("-", "_")}`,
        body_text: mark,
        language: "es",
        category: "Utility",
        status: "APPROVED",
        meta_template_id: randomUUID(),
      }),
    async sendingBroadcast() {
      return await add("broadcasts", { ...authored, name: mark, template_name: "promo", status: "sending" });
    },
    async broadcast() {
      const contact_id = await r.contact();
      const broadcast_id = await add("broadcasts", { ...authored, name: mark, template_name: "promo" });
      await add("broadcast_recipients", { broadcast_id, contact_id });
      return broadcast_id;
    },
    webhook: () =>
      add("webhook_endpoints", { ...own, url: `https://example.com/${mark}`, secret: encrypt("s"), events: ["message.received"] }),

    async callSettings() {
      await must(
        admin
          .from("call_workspace_settings")
          .upsert({ ...own, phone_number_id: company.line, outbound_enabled: true })
          .select("account_id"),
      );
    },
    /** Llamada entrante que suena para el agente de la empresa. */
    async call(fields: Row = {}) {
      const chat = await r.chat();
      const wa_call_id = `wacid.${randomUUID()}`;
      const id = await add("call_sessions", {
        ...own,
        contact_id: chat.contactId,
        conversation_id: chat.conversationId,
        wa_call_id,
        phone_number_id: company.line,
        offer_sdp: `v=0 ${mark}`,
        ring_user_ids: [company.members.agent.userId],
        expires_at: new Date(Date.now() + 600_000).toISOString(),
        ...fields,
      });
      return { id, waCallId: wa_call_id, conversationId: chat.conversationId, contactId: chat.contactId };
    },
    claimedCall: (fields: Row = {}) =>
      r.call({ status: "claimed", answered_by: company.members.agent.userId, ...fields }),
    async transcript() {
      const call = await r.claimedCall({ status: "ended", outcome: "accepted" });
      const consent_id = await add("call_transcription_consents", {
        ...own,
        contact_id: call.contactId,
        granted: true,
        evidence_source: "x",
        evidence_reference: "x",
        purpose: mark,
      });
      await must(
        admin
          .from("call_transcripts")
          .insert({ ...own, call_session_id: call.id, consent_id, state: "available", transcript_text: mark })
          .select("call_session_id"),
      );
      return call;
    },
    async pushEndpoint() {
      const endpoint = `https://fcm.googleapis.com/fcm/send/${randomUUID()}`;
      await must(
        admin
          .from("web_push_subscriptions")
          .insert({ ...own, user_id: company.members.viewer.userId, endpoint, p256dh: "x", auth: "x" })
          .select("endpoint"),
      );
      return endpoint;
    },
  };
  return r;
}

export type Resources = ReturnType<typeof resourcesOf>;

/** Uno de cada, para que un listado sin filtro tenga algo que enseñar. */
export async function fillCompany(r: Resources): Promise<void> {
  await r.aiConfig();
  await r.callSettings();
  await must(admin.from("accounts").update({ name: r.mark, brand_name: r.mark }).eq("id", r.company.accountId).select("id"));
  await must(admin.from("whatsapp_config").update({ waba_id: r.mark }).eq("account_id", r.company.accountId).select("id"));
  await must(admin.from("profiles").update({ full_name: r.mark }).eq("account_id", r.company.accountId).select("id"));
  await r.broadcast();
  for (const create of [
    r.media, r.tag, r.apiKey, r.invitation, r.adCampaign, r.document, r.proposal, r.automation, r.flow,
    r.quickReply, r.trackedLink, r.template, r.webhook, r.transcript, r.pushEndpoint,
  ]) await create();
}

/**
 * Huella de cada tabla con datos de la empresa. Una tabla sin `account_id`
 * (mensajes, pasos, nodos…) se asigna por la clave ajena que la une a una que sí.
 */
export async function companySnapshot(db: Client, accountId: string): Promise<Record<string, string>> {
  snapshotSql ??= await buildSnapshotSql(db);
  const { rows } = await db.query<{ name: string; hash: string }>(snapshotSql, [accountId]);
  return Object.fromEntries(rows.map((row) => [row.name, row.hash]));
}

let snapshotSql: string | undefined;

async function buildSnapshotSql(db: Client): Promise<string> {
  const { rows: tables } = await db.query<{ name: string; filter: string }>(`
    with scoped as (
      select attrelid from pg_attribute where attname = 'account_id' and not attisdropped
    ), tables as (
      select oid, relname from pg_class where relnamespace = 'public'::regnamespace and relkind in ('r', 'p')
    )
    select relname as name, case
      when relname = 'accounts' then 'id = $1'
      when oid in (select attrelid from scoped) then 'account_id = $1'
      else (
        select format('%I in (select %I from %s where account_id = $1)', a.attname, f.attname, c.confrelid::regclass)
        from pg_constraint c
        join pg_attribute a on a.attrelid = c.conrelid and a.attnum = c.conkey[1]
        join pg_attribute f on f.attrelid = c.confrelid and f.attnum = c.confkey[1]
        where c.conrelid = tables.oid and c.contype = 'f' and c.confrelid in (select attrelid from scoped)
        order by a.attnum limit 1
      ) end as filter
    from tables order by relname`);
  return tables
    .filter((table) => table.filter)
    .map(
      ({ name, filter }) =>
        // `last_used_at` de una clave se apunta después de responder.
        `select '${name}' as name, (
           select md5(string_agg(line, '|' order by line))
           from (select (to_jsonb(t) - 'last_used_at')::text as line from public."${name}" t where ${filter}) rows
         ) as hash`,
    )
    .join(" union all ");
}
