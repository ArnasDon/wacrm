'use client';

import { HEADER_MEDIA_KEY, type HeaderMedia } from '@/lib/broadcasts/header-media';
import { useState } from 'react';
import { createClient } from '@/lib/supabase/client';
import { Contact, MessageTemplate } from '@/types';
import { useScopedBusinessId } from '@/hooks/use-business';
import { canMessage } from '@/lib/optin/can-message';
import type { ConsentFields } from '@/lib/optin/consent';
import { buildOptInFields, isOptedOut } from '@/lib/optin/consent';
import { syncConsentTag } from '@/lib/optin/consent-tags';

export type CustomFieldOperator = 'is' | 'is_not' | 'contains';

export interface CustomFieldFilter {
  fieldId: string;
  operator: CustomFieldOperator;
  value: string;
}

export interface RecencyFilter {
  preset?: '24h' | '7d' | '30d';
  from?: string;
  to?: string;
}

/** Mirrors recencyBounds() in step2-select-audience.tsx — kept in sync so
 *  the estimate shown in the wizard matches what actually gets sent. */
function recencyBounds(f?: RecencyFilter): { from?: string; to?: string } | null {
  if (!f) return null;
  if (f.preset) {
    const now = new Date();
    const from = new Date(now);
    if (f.preset === '24h') from.setDate(from.getDate() - 1);
    else if (f.preset === '7d') from.setDate(from.getDate() - 7);
    else from.setDate(from.getDate() - 30);
    return { from: from.toISOString() };
  }
  if (f.from || f.to) {
    return {
      from: f.from ? new Date(f.from).toISOString() : undefined,
      to: f.to ? new Date(new Date(f.to).getTime() + 24 * 60 * 60 * 1000 - 1).toISOString() : undefined,
    };
  }
  return null;
}

export interface AudienceConfig {
  type: 'all' | 'tags' | 'custom_field' | 'csv';
  tagIds?: string[];
  customField?: CustomFieldFilter;
  csvContacts?: { phone: string; name?: string }[];
  /** Owner ticked the one-time attestation for this uploaded file. Never pre-ticked. */
  csvConsent?: boolean;
  excludeTagIds?: string[];
  createdWithin?: RecencyFilter;
  lastSeenWithin?: RecencyFilter;
}

export type VariableMapping =
  | { type: 'static'; value: string }
  | { type: 'field'; value: string }
  | { type: 'custom_field'; value: string };

interface BroadcastPayload {
  name: string;
  template: MessageTemplate;
  audience: AudienceConfig;
  variables: Record<string, VariableMapping>;
  /** Which AI agent replies to this campaign — null means none picked. */
  agentType?: string | null;
  /** Specific agents.id, when agentType isn't 'ecommerce'. */
  agentId?: string | null;
  /** Image / video attached to the header of every message (templates with a media header). */
  headerMedia?: HeaderMedia | null;
}

interface UseBroadcastSendingReturn {
  createAndSendBroadcast: (payload: BroadcastPayload) => Promise<string>;
  isProcessing: boolean;
  progress: number;
  skippedOptOut: number;  // NEW — how many were skipped due to opt-out
}

/**
 * Pacing. Each batch is ONE request carrying up to SEND_BATCH_SIZE
 * recipients (the server sends them one after another and returns one
 * result per phone). One request per contact used to hit our own
 * per-minute API limit after the first few messages.
 *
 * 20 recipients per call, ~1 second between calls: a few hundred messages a
 * minute, far under Meta's 80 messages/second per number, and each call
 * finishes well inside the route's 60 s budget.
 */
const SEND_BATCH_SIZE = 20;
const SEND_BATCH_DELAY_MS = 1000;
const INSERT_BATCH_SIZE = 200;
/** Times a batch is retried after a 429 before it is left for the sweep. */
const MAX_RATE_LIMIT_RETRIES = 3;

function sleep(ms: number) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

interface BroadcastApiResult {
  phone: string;
  status: 'sent' | 'failed' | 'skipped';
  whatsapp_message_id?: string;
  error?: string;
}

type CustomValueIndex = Map<string, Map<string, string>>;

export function resolveVariables(
  variables: Record<string, VariableMapping>,
  contact: Contact,
  customValues?: Map<string, string>,
): string[] {
  const keys = Object.keys(variables).sort((a, b) => {
    const an = Number(a);
    const bn = Number(b);
    if (Number.isFinite(an) && Number.isFinite(bn)) return an - bn;
    return a.localeCompare(b);
  });

  return keys.map((key) => {
    const v = variables[key];
    if (v.type === 'static') return v.value;
    if (v.type === 'field') {
      const fieldMap: Record<string, string | undefined> = {
        name: contact.name,
        phone: contact.phone,
        email: contact.email,
        company: contact.company,
      };
      return fieldMap[v.value] ?? '';
    }
    return customValues?.get(v.value) ?? '';
  });
}

async function fetchCustomValueIndex(
  supabase: ReturnType<typeof createClient>,
  contactIds: string[],
): Promise<CustomValueIndex> {
  const index: CustomValueIndex = new Map();
  if (contactIds.length === 0) return index;

  const PAGE = 500;
  for (let i = 0; i < contactIds.length; i += PAGE) {
    const slice = contactIds.slice(i, i + PAGE);
    const { data } = await supabase
      .from('contact_custom_values')
      .select('contact_id, custom_field_id, value')
      .in('contact_id', slice);

    for (const row of data ?? []) {
      const bucket = index.get(row.contact_id) ?? new Map<string, string>();
      bucket.set(row.custom_field_id, row.value ?? '');
      index.set(row.contact_id, bucket);
    }
  }
  return index;
}

export function useBroadcastSending(): UseBroadcastSendingReturn {
  const businessId = useScopedBusinessId();
  const [isProcessing, setIsProcessing] = useState(false);
  const [progress, setProgress] = useState(0);
  const [skippedOptOut, setSkippedOptOut] = useState(0);

  async function resolveAudience(
    audience: AudienceConfig,
    category: string | null | undefined = 'marketing',
  ): Promise<Contact[]> {
    const supabase = createClient();
    let contacts: Contact[] = [];

    if (audience.type === 'all') {
      // "All" means all of THIS business. The estimate on the audience
      // step is scoped the same way, and the two must agree — a send
      // that reaches more people than the preview said is the worst
      // direction for this particular mistake.
      if (!businessId) throw new Error('Still loading your business — try again in a moment');
      const { data, error } = await supabase
        .from('contacts')
        .select('*')
        // Website widget visitors carry a "web_..." placeholder, not a
        // real WhatsApp number — sending to it would just fail Meta's
        // send and count as a bogus failure.
        .not('phone', 'ilike', 'web%')
        .eq('business_id', businessId);
      if (error) throw new Error(`Failed to fetch contacts: ${error.message}`);
      contacts = data ?? [];
    } else if (
      audience.type === 'tags' &&
      audience.tagIds &&
      audience.tagIds.length > 0
    ) {
      const { data: contactTags, error: tagError } = await supabase
        .from('contact_tags')
        .select('contact_id')
        .in('tag_id', audience.tagIds);

      if (tagError) throw new Error(`Failed to fetch contact tags: ${tagError.message}`);

      if (contactTags && contactTags.length > 0) {
        const uniqueContactIds = [...new Set(contactTags.map((ct) => ct.contact_id))];
        const { data, error } = await supabase
          .from('contacts')
          .select('*')
          .in('id', uniqueContactIds);
        if (error) throw new Error(`Failed to fetch contacts: ${error.message}`);
        contacts = data ?? [];
      }
    } else if (audience.type === 'custom_field' && audience.customField) {
      contacts = await resolveCustomFieldAudience(supabase, audience.customField);
    } else if (audience.type === 'csv' && audience.csvContacts) {
      contacts = await upsertCsvContacts(supabase, audience.csvContacts, Boolean(audience.csvConsent));
    }

    // Apply exclude tags
    if (audience.excludeTagIds && audience.excludeTagIds.length > 0) {
      const { data: excludeRows } = await supabase
        .from('contact_tags')
        .select('contact_id')
        .in('tag_id', audience.excludeTagIds);
      const excludedIds = new Set((excludeRows ?? []).map((r) => r.contact_id));
      contacts = contacts.filter((c) => !excludedIds.has(c.id));
    }

    // Apply "Created At" recency filter — same bounds as the wizard's
    // estimate, so what actually sends matches what was previewed.
    const createdBounds = recencyBounds(audience.createdWithin);
    if (createdBounds) {
      contacts = contacts.filter((c) => {
        const createdAt = (c as unknown as { created_at?: string }).created_at;
        if (!createdAt) return false;
        if (createdBounds.from && createdAt < createdBounds.from) return false;
        if (createdBounds.to && createdAt > createdBounds.to) return false;
        return true;
      });
    }

    // Apply "Last Seen" recency filter, via conversations.last_message_at.
    const lastSeenBounds = recencyBounds(audience.lastSeenWithin);
    if (lastSeenBounds && contacts.length > 0) {
      let q = supabase
        .from('conversations')
        .select('contact_id, last_message_at')
        .in('contact_id', contacts.map((c) => c.id));
      if (lastSeenBounds.from) q = q.gte('last_message_at', lastSeenBounds.from);
      if (lastSeenBounds.to) q = q.lte('last_message_at', lastSeenBounds.to);
      const { data: activeRows } = await q;
      const activeIds = new Set((activeRows ?? []).map((r) => r.contact_id));
      contacts = contacts.filter((c) => activeIds.has(c.id));
    }

    // ── CONSENT FILTER (A-04 / A-13 / A-14) ────────────────────────
    // Same rule the server enforces (src/lib/optin/can-message.ts):
    //   marketing templates  -> only explicitly opted-in contacts
    //   utility/auth         -> everyone who has not opted out
    // The server re-checks at send time; this keeps the preview honest.
    const before = contacts.length;
    let skippedOptOut = 0;
    let skippedNoConsent = 0;
    contacts = contacts.filter((c) => {
      const verdict = canMessage(c as unknown as ConsentFields, { category });
      if (verdict.allowed) return true;
      if (verdict.code === 'OPTED_OUT') skippedOptOut++;
      else skippedNoConsent++;
      return false;
    });
    const skipped = before - contacts.length;
    if (skipped > 0) {
      console.info(`[broadcast] excluded ${skippedOptOut} opted-out and ${skippedNoConsent} not-opted-in contact(s)`);
    }
    return Object.assign(contacts, { _skippedOptOut: skipped, _skippedOptOutOnly: skippedOptOut, _skippedNoConsent: skippedNoConsent });
  }

  async function resolveCustomFieldAudience(
    supabase: ReturnType<typeof createClient>,
    filter: CustomFieldFilter,
  ): Promise<Contact[]> {
    const { fieldId, operator, value } = filter;

    let query = supabase
      .from('contact_custom_values')
      .select('contact_id')
      .eq('custom_field_id', fieldId);

    if (operator === 'is') query = query.eq('value', value);
    else if (operator === 'is_not') query = query.neq('value', value);
    else if (operator === 'contains') query = query.ilike('value', `%${value}%`);

    const { data: matches, error: matchErr } = await query;
    if (matchErr) throw new Error(`Custom-field filter failed: ${matchErr.message}`);

    const contactIds = [...new Set((matches ?? []).map((m) => m.contact_id))];
    if (contactIds.length === 0) return [];

    const { data, error } = await supabase
      .from('contacts')
      .select('*')
      .in('id', contactIds);
    if (error) throw new Error(`Failed to fetch contacts: ${error.message}`);
    return data ?? [];
  }

  async function upsertCsvContacts(
    supabase: ReturnType<typeof createClient>,
    csvRows: { phone: string; name?: string }[],
    consent = false,
  ): Promise<Contact[]> {
    if (csvRows.length === 0) return [];

    const { data: { session } } = await supabase.auth.getSession();
    const user = session?.user;
    if (!user) throw new Error('You are not signed in.');

    // Identity = last 10 digits, so +91..., 91... and bare numbers are one person.
    const keyOf = (p: string) => p.replace(/\D/g, '').slice(-10);
    const uniqueByKey = new Map<string, { phone: string; name?: string }>();
    for (const row of csvRows) {
      if (row.phone && keyOf(row.phone).length >= 7) uniqueByKey.set(keyOf(row.phone), row);
    }
    const keys = [...uniqueByKey.keys()];

    // Find existing contacts by last-4 suffix (cheap), then confirm by full key.
    const suffixes = [...new Set(keys.map((k) => k.slice(-4)))];
    const byKey = new Map<string, Contact>();
    const LOOKUP_CHUNK = 20;
    for (let i = 0; i < suffixes.length; i += LOOKUP_CHUNK) {
      const chunk = suffixes.slice(i, i + LOOKUP_CHUNK);
      const { data: existing, error: lookupErr } = await supabase
        .from('contacts')
        .select('*')
        .eq('user_id', user.id)
        .or(chunk.map((s) => `phone.like.%${s}`).join(','))
        .limit(1000);
      if (lookupErr) throw new Error(`Failed to look up CSV contacts: ${lookupErr.message}`);
      for (const c of (existing ?? []) as Contact[]) {
        if (!c.phone) continue;
        const k = keyOf(c.phone);
        if (!uniqueByKey.has(k)) continue;
        const prev = byKey.get(k);
        // Prefer an opted-out row so an opt-out can never be bypassed, then an opted-in one.
        const rank = (x: Contact) => (isOptedOut(x as unknown as ConsentFields) ? 2 : x.opt_in_status === 'opted_in' ? 1 : 0);
        if (!prev || rank(c) > rank(prev)) byKey.set(k, c);
      }
    }

    const missing = keys
      .filter((k) => !byKey.has(k))
      .map((k) => {
        const row = uniqueByKey.get(k)!;
        return {
          user_id: user.id,
          business_id: businessId,
          phone: row.phone,
          name: row.name ?? null,
          ...(consent ? buildOptInFields('file_upload') : {}),
        };
      });

    const INSERT_CHUNK = 200;
    for (let i = 0; i < missing.length; i += INSERT_CHUNK) {
      const chunk = missing.slice(i, i + INSERT_CHUNK);
      const { data: inserted, error: insertErr } = await supabase
        .from('contacts')
        .insert(chunk)
        .select();
      if (insertErr) throw new Error(`Failed to create CSV contacts: ${insertErr.message}`);
      for (const c of (inserted ?? []) as Contact[]) {
        if (c.phone) byKey.set(keyOf(c.phone), c);
      }
    }

    const result = keys.map((k) => byKey.get(k)).filter((c): c is Contact => Boolean(c));

    // One tick for the whole file: record opt-in for existing contacts that
    // are not opted out (an opt-out is never overridden by an upload).
    if (consent) {
      const toOptIn = result.filter(
        (c) => c.opt_in_status !== 'opted_in' && !isOptedOut(c as unknown as ConsentFields),
      );
      const ids = toOptIn.map((c) => c.id);
      for (let i = 0; i < ids.length; i += 200) {
        const { error } = await supabase
          .from('contacts')
          .update(buildOptInFields('file_upload'))
          .eq('user_id', user.id)
          .in('id', ids.slice(i, i + 200));
        if (error) throw new Error(`Failed to record opt-in: ${error.message}`);
      }
      const optedIds = result
        .filter((c) => !isOptedOut(c as unknown as ConsentFields))
        .map((c) => c.id);
      try { await syncConsentTag(supabase, user.id, optedIds, 'opted_in'); } catch { /* cosmetic */ }
      // reflect new status in the in-memory rows used by the send filter
      for (const c of toOptIn) Object.assign(c, buildOptInFields('file_upload'));
    }

    return result;
  }

  async function createAndSendBroadcast(payload: BroadcastPayload): Promise<string> {
    setIsProcessing(true);
    setProgress(0);
    setSkippedOptOut(0);

    const supabase = createClient();

    try {
      const { data: { session } } = await supabase.auth.getSession();
      const user = session?.user;
      if (!user) throw new Error('You are not signed in.');

      // ── 1. Resolve audience (opt-outs filtered here) ──────────────
      setProgress(5);
      const contacts = await resolveAudience(payload.audience, payload.template.category);

      // Surface the skipped count
      const skipped = (contacts as unknown as Record<string, unknown>)._skippedOptOut as number ?? 0;
      setSkippedOptOut(skipped);

      if (contacts.length === 0) {
        throw new Error(
          skipped > 0
            ? `All ${skipped} contacts were excluded (opted out, or no recorded opt-in for a marketing message). No broadcast sent.`
            : 'No contacts found for this audience.',
        );
      }

      // ── 2. Create broadcast row ───────────────────────────────────
      setProgress(10);
      const { data: broadcast, error: broadcastError } = await supabase
        .from('broadcasts')
        .insert({
          user_id: user.id,
          name: payload.name,
          template_name: payload.template.name,
          template_language: payload.template.language ?? 'en_US',
          template_variables: payload.variables,
          audience_filter: {
            type: payload.audience.type,
            tagIds: payload.audience.tagIds,
            customField: payload.audience.customField,
            excludeTagIds: payload.audience.excludeTagIds,
            // Stored so Resume and the sweep send the same header media.
            ...(payload.headerMedia ? { [HEADER_MEDIA_KEY]: payload.headerMedia } : {}),
          },
          // Which agent answers replies to this campaign (broadcast
          // wizard's "Who replies to this campaign?" picker). Read back
          // by checkBroadcastReply() in the agent router.
          agent_type: payload.agentType ?? null,
          agent_id: payload.agentType === 'ecommerce' ? null : (payload.agentId ?? null),
          status: 'sending',
          total_recipients: contacts.length,
          sent_count: 0,
          delivered_count: 0,
          read_count: 0,
          replied_count: 0,
          failed_count: 0,
        })
        .select()
        .single();

      if (broadcastError || !broadcast) {
        throw new Error(`Failed to create broadcast: ${broadcastError?.message ?? 'unknown'}`);
      }

      // ── 3. Pre-fetch custom values ────────────────────────────────
      setProgress(15);
      const customValueIndex = await fetchCustomValueIndex(
        supabase,
        contacts.map((c) => c.id),
      );

      // ── 4. Insert recipient rows ──────────────────────────────────
      //
      // The resolved variables are stored with each row, not just used
      // in the send below. Sending happens in this browser tab: close
      // it, sleep the laptop, lose the network, and the loop stops with
      // recipients still pending. Storing the params is what lets the
      // server pick those up later and finish the campaign.
      //
      // Resolved once, here, rather than re-derived at resume time. A
      // contact renamed or edited in between would otherwise receive a
      // different message from everyone else in the same campaign.
      setProgress(20);
      for (let i = 0; i < contacts.length; i += INSERT_BATCH_SIZE) {
        const chunk = contacts.slice(i, i + INSERT_BATCH_SIZE);
        await supabase.from('broadcast_recipients').insert(
          chunk.map((c) => ({
            broadcast_id: broadcast.id,
            contact_id: c.id,
            status: 'pending',
            params: resolveVariables(
              payload.variables,
              c,
              customValueIndex.get(c.id),
            ),
          })),
        );
      }

      // ── 5. Send in paced batches ──────────────────────────────────
      const results: BroadcastApiResult[] = [];
      const sendProgress = (done: number) => {
        setProgress(20 + Math.round((done / contacts.length) * 75));
      };

      // Recipients the server never tried because our API said "slow down"
      // even after retries. Their rows are still 'pending', which is exactly
      // what lets the sweep / Resume finish them; they are not failures.
      let deferred = 0;

      /** Send one batch as ONE request; returns one result per contact. */
      async function sendBatch(
        batch: Contact[],
      ): Promise<{ results: BroadcastApiResult[]; deferred: number }> {
        const body = JSON.stringify({
          broadcast_id: broadcast.id,
          // contact_id is what lets the server write each send back
          // against this campaign's recipient row. Without it the row
          // stays 'pending' forever and Meta's delivery and read receipts
          // have nothing to match.
          recipients: batch.map((contact) => ({
            phone: contact.phone,
            contact_id: contact.id,
            params: resolveVariables(
              payload.variables,
              contact,
              customValueIndex.get(contact.id),
            ),
          })),
          template_name: payload.template.name,
          template_language: payload.template.language ?? 'en_US',
          header_media: payload.headerMedia ?? undefined,
        });
        const failAll = (error: string) => ({
          results: batch.map(
            (c): BroadcastApiResult => ({ phone: c.phone, status: 'failed', error }),
          ),
          deferred: 0,
        });

        for (let attempt = 0; attempt <= MAX_RATE_LIMIT_RETRIES; attempt++) {
          try {
            const res = await fetch('/api/whatsapp/broadcast', {
              method: 'POST',
              headers: { 'Content-Type': 'application/json' },
              body,
            });
            const data = await res.json().catch(() => ({}));

            if (res.status === 429) {
              // Not a failure: nothing was sent. Wait as long as the server
              // asked, then try the same batch again.
              if (attempt < MAX_RATE_LIMIT_RETRIES) {
                const waitSec = Math.min(Math.max(Number(data?.retry_after_seconds) || 5, 1), 60);
                await sleep(waitSec * 1000 + 250);
                continue;
              }
              return { results: [], deferred: batch.length };
            }

            if (!res.ok) {
              // The whole batch was refused: signed out, WhatsApp
              // disconnected, wallet empty, and so on.
              return failAll(
                data?.message ?? data?.error ?? `Request failed (${res.status})`,
              );
            }

            const byPhone = new Map<string, BroadcastApiResult>();
            for (const r of (data.results ?? []) as BroadcastApiResult[]) {
              byPhone.set(r.phone, r);
            }
            return {
              results: batch.map((c): BroadcastApiResult => {
                const r = byPhone.get(c.phone);
                if (!r) {
                  return { phone: c.phone, status: 'failed', error: 'No result returned for this contact' };
                }
                // The server records a skipped recipient as failed in the
                // campaign rows, so count it the same way here.
                if (r.status === 'skipped') return { ...r, status: 'failed' };
                return r;
              }),
              deferred: 0,
            };
          } catch (err) {
            return failAll(err instanceof Error ? err.message : 'unknown');
          }
        }
        return { results: [], deferred: batch.length };
      }

      for (let i = 0; i < contacts.length; i += SEND_BATCH_SIZE) {
        const batch = contacts.slice(i, i + SEND_BATCH_SIZE);

        const out = await sendBatch(batch);
        results.push(...out.results);
        deferred += out.deferred;
        sendProgress(i + batch.length);

        // Pace: wait between batches (except the last one)
        if (i + SEND_BATCH_SIZE < contacts.length) {
          await sleep(SEND_BATCH_DELAY_MS);
        }
      }

      // ── 6. Mark broadcast sent ────────────────────────────────────
      setProgress(97);
      const sentCount = results.filter((r) => r.status === 'sent').length;
      const failedCount = results.filter((r) => r.status === 'failed').length;

      await supabase
        .from('broadcasts')
        .update({
          // Anything left unsent because of rate limiting keeps the campaign
          // open ('sending') so it can be resumed, instead of being reported
          // as finished or failed.
          status:
            deferred > 0
              ? 'sending'
              : failedCount === contacts.length
                ? 'failed'
                : 'sent',
          sent_count: sentCount,
          failed_count: failedCount,
          updated_at: new Date().toISOString(),
        })
        .eq('id', broadcast.id);

      setProgress(100);
      return broadcast.id;
    } finally {
      setIsProcessing(false);
    }
  }

  return { createAndSendBroadcast, isProcessing, progress, skippedOptOut };
}
