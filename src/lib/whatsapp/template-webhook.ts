/**
 * Handlers for Meta's template-lifecycle webhook events.
 *
 * Meta delivers three template-related webhook fields, each with a
 * different `value` shape:
 *
 *   - message_template_status_update      — APPROVED / REJECTED / PAUSED / etc.
 *   - message_template_quality_update     — GREEN / YELLOW / RED quality score
 *   - message_template_components_update  — Meta auto-modified the template
 *
 * The route handler at /api/whatsapp/webhook receives every change and
 * delegates here when `change.field` starts with `message_template_`.
 *
 * ─── Setup requirement (out-of-band) ──────────────────────────────
 * These fields are NOT subscribed to by default. In Meta App Dashboard
 * → WhatsApp → Configuration → Webhooks, you must explicitly toggle
 * each of the three fields above. There is no API to do this for
 * Cloud API apps — it's a one-time manual step per app. Until that's
 * done, status updates only land via the manual "Sync from Meta"
 * button (the legacy fallback, intentionally preserved).
 *
 * ─── Unknown templates (issue #534) ───────────────────────────────
 * A template created directly in Meta Business Manager has no local
 * row until someone presses "Sync from Meta", so its status / quality
 * events used to match 0 rows and be dropped. Both handlers now fall
 * back to creating a stub row: the WABA id on the webhook entry
 * resolves the owning account via `whatsapp_config.waba_id`, and the
 * stub carries the identity (name / language / meta_template_id) plus
 * whatever the event told us (status, rejection reason, quality
 * score). Components are NOT known at this point — `body_text` is
 * stored as '' (the same placeholder the sync route uses for a
 * body-less template) and "Sync from Meta" backfills them, matching
 * the stub on (account_id, name, language).
 */

import type { SupabaseClient } from '@supabase/supabase-js'
import { isSignedByAccountApp, type AppBindingConfig } from './app-binding'
import {
  clearsRejectionReason,
  templateStatusFromWebhookEvent,
} from './template-status-normalize'
import type { WebhookSigner } from './webhook-signature'

const TEMPLATE_WEBHOOK_FIELDS = new Set([
  'message_template_status_update',
  'message_template_quality_update',
  'message_template_components_update',
])

export function isTemplateWebhookField(field: string): boolean {
  return TEMPLATE_WEBHOOK_FIELDS.has(field)
}

interface TemplateStatusUpdateValue {
  event?: string
  message_template_id?: string | number
  message_template_name?: string
  message_template_language?: string
  reason?: string
}

interface TemplateQualityUpdateValue {
  message_template_id?: string | number
  message_template_name?: string
  message_template_language?: string
  previous_quality_score?: string
  new_quality_score?: string
}

interface TemplateComponentsUpdateValue {
  message_template_id?: string | number
  message_template_name?: string
  message_template_language?: string
}

export interface TemplateWebhookChange {
  field: string
  value: unknown
  wabaId?: string
  signer: WebhookSigner
}

/** `body_text` is NOT NULL; the sync route uses '' for a body-less template too. */
const STUB_BODY_TEXT = ''
const DEFAULT_TEMPLATE_LANGUAGE = 'en_US'
/** Postgres unique_violation — the row appeared between our UPDATE and INSERT. */
const PG_UNIQUE_VIOLATION = '23505'

/**
 * Dispatch a single change record to the matching handler. Returns
 * silently on unrecognised fields — the caller already pre-filtered
 * via isTemplateWebhookField, but treat unknown values as no-ops
 * defensively in case Meta adds new template fields later.
 */
export async function handleTemplateWebhookChange(
  change: TemplateWebhookChange,
  // SupabaseClient typed loosely — the webhook route lazy-initialises
  // the admin client and exposes it as `any`. Type as the generic
  // SupabaseClient here so this module is testable in isolation.
  supabase: SupabaseClient,
): Promise<void> {
  switch (change.field) {
    case 'message_template_status_update':
      await handleStatusUpdate(
        change.value as TemplateStatusUpdateValue,
        supabase,
        change.wabaId,
        change.signer,
      )
      return
    case 'message_template_quality_update':
      await handleQualityUpdate(
        change.value as TemplateQualityUpdateValue,
        supabase,
        change.wabaId,
        change.signer,
      )
      return
    case 'message_template_components_update':
      handleComponentsUpdate(
        change.value as TemplateComponentsUpdateValue,
      )
      return
  }
}

interface WabaConfig extends AppBindingConfig {
  user_id: string
}

interface TemplateEvent {
  kind: string
  metaTemplateId: string
  name: string | undefined
  language: string | undefined
  wabaId: string | undefined
  signer: WebhookSigner
  fields: Record<string, unknown>
  supabase: SupabaseClient
}

function describeTemplate(event: TemplateEvent): string {
  return `meta_template_id ${event.metaTemplateId} (${event.name ?? 'unnamed'}), WABA ${event.wabaId ?? 'unknown'}`
}

async function findConfigsForWaba(event: TemplateEvent): Promise<WabaConfig[]> {
  if (!event.wabaId) {
    console.warn(
      `[template-webhook] ${event.kind} for template ${describeTemplate(event)} — no WABA id on the webhook entry, cannot resolve the account; run "Sync from Meta".`,
    )
    return []
  }

  const { data, error } = await event.supabase
    .from('whatsapp_config')
    .select('*')
    .eq('waba_id', event.wabaId)

  if (error) {
    console.error(
      `[template-webhook] ${event.kind} for template ${describeTemplate(event)} — whatsapp_config lookup failed:`,
      error.message,
    )
    return []
  }
  if (!data || data.length === 0) {
    console.warn(
      `[template-webhook] ${event.kind} for template ${describeTemplate(event)} — no whatsapp_config rows match that WABA id; event ignored.`,
    )
    return []
  }

  const signedConfigs: WabaConfig[] = []
  for (const config of data as WabaConfig[]) {
    if (await isSignedByAccountApp(event.supabase, config, event.signer)) {
      signedConfigs.push(config)
    }
  }
  return signedConfigs
}

function updateTemplateInAccounts(event: TemplateEvent, configs: WabaConfig[]) {
  return event.supabase
    .from('message_templates')
    .update(event.fields)
    .eq('meta_template_id', event.metaTemplateId)
    .in(
      'account_id',
      configs.map((config) => config.account_id),
    )
    .select('id')
}

async function applyTemplateEvent(event: TemplateEvent): Promise<void> {
  const configs = await findConfigsForWaba(event)
  if (configs.length === 0) return

  const { data, error } = await updateTemplateInAccounts(event, configs)
  if (error) {
    console.error(
      `[template-webhook] ${event.kind} failed for meta_template_id`,
      event.metaTemplateId,
      error.message,
    )
    return
  }
  if (!data || data.length === 0) {
    await createStubForUnknownTemplate(event, configs)
  }
}

async function handleStatusUpdate(
  value: TemplateStatusUpdateValue,
  supabase: SupabaseClient,
  wabaId: string | undefined,
  signer: WebhookSigner,
): Promise<void> {
  const metaTemplateId =
    value.message_template_id !== undefined
      ? String(value.message_template_id)
      : null
  if (!metaTemplateId || !value.event) {
    console.warn(
      '[template-webhook] status update missing message_template_id or event:',
      value,
    )
    return
  }

  const status = templateStatusFromWebhookEvent(value.event)
  if (!status) {
    console.info(
      `[template-webhook] event ${value.event} for meta_template_id ${metaTemplateId} is not a status change; status left as is`,
    )
    return
  }

  // Persist the rejection reason on REJECTED — that's the only event
  // where Meta sends a human-readable explanation.
  const update: Record<string, unknown> = { status }
  if (status === 'REJECTED') {
    update.rejection_reason = value.reason ?? 'Rejected by Meta'
    update.submission_error = null
  } else if (clearsRejectionReason(status)) {
    update.rejection_reason = null
    update.submission_error = null
  }

  await applyTemplateEvent({
    kind: 'status update',
    metaTemplateId,
    name: value.message_template_name,
    language: value.message_template_language,
    wabaId,
    signer,
    fields: update,
    supabase,
  })
}

async function handleQualityUpdate(
  value: TemplateQualityUpdateValue,
  supabase: SupabaseClient,
  wabaId: string | undefined,
  signer: WebhookSigner,
): Promise<void> {
  const metaTemplateId =
    value.message_template_id !== undefined
      ? String(value.message_template_id)
      : null
  if (!metaTemplateId) {
    console.warn(
      '[template-webhook] quality update missing message_template_id:',
      value,
    )
    return
  }

  const raw = value.new_quality_score
  const score =
    raw && ['GREEN', 'YELLOW', 'RED'].includes(raw.toUpperCase())
      ? (raw.toUpperCase() as 'GREEN' | 'YELLOW' | 'RED')
      : null

  await applyTemplateEvent({
    kind: 'quality update',
    metaTemplateId,
    name: value.message_template_name,
    language: value.message_template_language,
    wabaId,
    signer,
    fields: { quality_score: score },
    supabase,
  })
}

/**
 * NOTE: the sync itself is not triggered here. Its logic lives inside
 * the POST handler of /api/whatsapp/templates/sync (behind
 * requireRole('admin') and the caller's session), so there is nothing
 * reusable from a webhook context without refactoring that route.
 * The stub is enough for the status / quality to show up in the UI;
 * components arrive on the next manual sync.
 */
async function createStubForUnknownTemplate(
  event: TemplateEvent,
  configs: WabaConfig[],
): Promise<void> {
  const { kind, metaTemplateId, name, supabase } = event
  const where = describeTemplate(event)

  if (!name) {
    console.warn(
      `[template-webhook] ${kind} for unknown template ${where} — event has no message_template_name, cannot create a stub row; run "Sync from Meta".`,
    )
    return
  }
  if (configs.length > 1) {
    console.warn(
      `[template-webhook] ${kind} for unknown template ${where} — ${configs.length} whatsapp_config rows match that WABA id; not creating a stub. Run "Sync from Meta" for the owning account.`,
    )
    return
  }

  const config = configs[0]
  // account_id is tenancy; user_id is the NOT NULL audit FK — the
  // config owner, same convention the webhook uses for inbound writes.
  // `category` and `status` fall back to their column defaults unless
  // the event supplied them (status events do, quality events don't).
  const stub = {
    account_id: config.account_id,
    user_id: config.user_id,
    meta_template_id: metaTemplateId,
    name,
    language: event.language || DEFAULT_TEMPLATE_LANGUAGE,
    body_text: STUB_BODY_TEXT,
    ...event.fields,
  }

  const { error: insertError } = await supabase
    .from('message_templates')
    .insert(stub)

  if (!insertError) {
    console.info(
      `[template-webhook] ${kind} for unknown template ${where} — created stub row for account ${config.account_id}; run "Sync from Meta" to backfill components.`,
    )
    return
  }

  if ((insertError as { code?: string }).code !== PG_UNIQUE_VIOLATION) {
    console.error(
      `[template-webhook] ${kind} for unknown template ${where} — stub insert failed:`,
      insertError.message,
    )
    return
  }

  // Unique violation: either a concurrent sync/webhook just created the
  // row, or the account already has a local
  // row that isn't linked to this meta_template_id. Retry the original
  // UPDATE once — it covers the first case; the second still needs a
  // sync and is logged as such.
  const { data, error } = await updateTemplateInAccounts(event, configs)
  if (error) {
    console.error(
      `[template-webhook] ${kind} for unknown template ${where} — retry after unique violation failed:`,
      error.message,
    )
    return
  }
  if (!data || data.length === 0) {
    console.warn(
      `[template-webhook] ${kind} for unknown template ${where} — a local row with the same name/language exists but is not linked to this meta_template_id; run "Sync from Meta" to link it.`,
    )
  }
}

/**
 * Meta auto-modified the template (typically a category reclassification
 * — e.g. Marketing → Utility after content review).
 *
 * For v1 we just log and let the user pull updated components via the
 * existing "Sync from Meta" button — persisting Meta's modified
 * components without showing the user would silently change what they
 * thought they submitted. A future PR could mark the row with a
 * "Meta modified this template" banner.
 */
function handleComponentsUpdate(value: TemplateComponentsUpdateValue): void {
  console.info(
    '[template-webhook] components updated by Meta for template',
    value.message_template_id,
    value.message_template_name,
    '— run "Sync from Meta" in Settings to pull the new components.',
  )
}
