import { AccountConflictError } from '@/lib/db/repositories/account-errors';
import {
  createMessageTemplate,
  findMessageTemplateByAccountAndMetaId,
  findWhatsappConfigsByWabaId,
  updateMessageTemplate,
  type TemplateStatus,
} from '@/lib/db/repositories/whatsapp.repo';
import { isSignedByAccountApp, type AppBindingConfig } from './app-binding';
import {
  clearsRejectionReason,
  templateStatusFromWebhookEvent,
} from './template-status-normalize';
import type { WebhookSigner } from './webhook-signature';

const TEMPLATE_WEBHOOK_FIELDS = new Set([
  'message_template_status_update',
  'message_template_quality_update',
  'message_template_components_update',
]);

export function isTemplateWebhookField(field: string): boolean {
  return TEMPLATE_WEBHOOK_FIELDS.has(field);
}

interface TemplateStatusUpdateValue {
  event?: string;
  message_template_id?: string | number;
  message_template_name?: string;
  message_template_language?: string;
  reason?: string;
}

interface TemplateQualityUpdateValue {
  message_template_id?: string | number;
  message_template_name?: string;
  message_template_language?: string;
  previous_quality_score?: string;
  new_quality_score?: string;
}

interface TemplateComponentsUpdateValue {
  message_template_id?: string | number;
  message_template_name?: string;
  message_template_language?: string;
}

export interface TemplateWebhookChange {
  field: string;
  value: unknown;
  wabaId?: string;
  signer: WebhookSigner;
}

const STUB_BODY_TEXT = '';
const DEFAULT_TEMPLATE_LANGUAGE = 'en_US';

export async function handleTemplateWebhookChange(
  change: TemplateWebhookChange,
): Promise<void> {
  switch (change.field) {
    case 'message_template_status_update':
      await handleStatusUpdate(
        change.value as TemplateStatusUpdateValue,
        change.wabaId,
        change.signer,
      );
      return;
    case 'message_template_quality_update':
      await handleQualityUpdate(
        change.value as TemplateQualityUpdateValue,
        change.wabaId,
        change.signer,
      );
      return;
    case 'message_template_components_update':
      handleComponentsUpdate(change.value as TemplateComponentsUpdateValue);
      return;
  }
}

interface WabaConfig extends AppBindingConfig {
  user_id: string;
}

interface TemplatePatch {
  status?: TemplateStatus;
  rejectionReason?: string | null;
  submissionError?: string | null;
  qualityScore?: 'GREEN' | 'YELLOW' | 'RED' | null;
}

interface TemplateEvent {
  kind: string;
  metaTemplateId: string;
  name: string | undefined;
  language: string | undefined;
  wabaId: string | undefined;
  signer: WebhookSigner;
  patch: TemplatePatch;
}

function describeTemplate(event: TemplateEvent): string {
  return `meta_template_id ${event.metaTemplateId} (${event.name ?? 'unnamed'}), WABA ${event.wabaId ?? 'unknown'}`;
}

async function findConfigsForWaba(event: TemplateEvent): Promise<WabaConfig[]> {
  if (!event.wabaId) {
    console.warn(
      `[template-webhook] ${event.kind} for template ${describeTemplate(event)} — no WABA id on the webhook entry.`,
    );
    return [];
  }

  let rows;
  try {
    rows = await findWhatsappConfigsByWabaId(event.wabaId);
  } catch (err) {
    console.error(
      `[template-webhook] ${event.kind} for template ${describeTemplate(event)} — lookup failed:`,
      err instanceof Error ? err.message : err,
    );
    return [];
  }

  if (rows.length === 0) {
    console.warn(
      `[template-webhook] ${event.kind} for template ${describeTemplate(event)} — no whatsapp_config rows match.`,
    );
    return [];
  }

  const signed: WabaConfig[] = [];
  for (const config of rows) {
    if (await isSignedByAccountApp(config, event.signer)) {
      signed.push(config);
    }
  }
  return signed;
}

async function updateTemplateInAccounts(
  event: TemplateEvent,
  configs: WabaConfig[],
): Promise<boolean> {
  let updatedAny = false;
  for (const cfg of configs) {
    const existing = await findMessageTemplateByAccountAndMetaId(
      cfg.account_id,
      event.metaTemplateId,
    );
    if (!existing) continue;
    await updateMessageTemplate(cfg.account_id, existing.id, event.patch);
    updatedAny = true;
  }
  return updatedAny;
}

async function applyTemplateEvent(event: TemplateEvent): Promise<void> {
  const configs = await findConfigsForWaba(event);
  if (configs.length === 0) return;

  try {
    const updated = await updateTemplateInAccounts(event, configs);
    if (!updated) {
      await createStubForUnknownTemplate(event, configs);
    }
  } catch (err) {
    console.error(
      `[template-webhook] ${event.kind} failed for meta_template_id`,
      event.metaTemplateId,
      err instanceof Error ? err.message : err,
    );
  }
}

async function handleStatusUpdate(
  value: TemplateStatusUpdateValue,
  wabaId: string | undefined,
  signer: WebhookSigner,
): Promise<void> {
  const metaTemplateId =
    value.message_template_id !== undefined
      ? String(value.message_template_id)
      : null;
  if (!metaTemplateId || !value.event) {
    console.warn(
      '[template-webhook] status update missing message_template_id or event:',
      value,
    );
    return;
  }

  const status = templateStatusFromWebhookEvent(value.event) as TemplateStatus | null;
  if (!status) {
    console.info(
      `[template-webhook] event ${value.event} for meta_template_id ${metaTemplateId} is not a status change.`,
    );
    return;
  }

  const patch: TemplatePatch = { status };
  if (status === 'REJECTED') {
    patch.rejectionReason = value.reason ?? 'Rejected by Meta';
    patch.submissionError = null;
  } else if (clearsRejectionReason(status)) {
    patch.rejectionReason = null;
    patch.submissionError = null;
  }

  await applyTemplateEvent({
    kind: 'status update',
    metaTemplateId,
    name: value.message_template_name,
    language: value.message_template_language,
    wabaId,
    signer,
    patch,
  });
}

async function handleQualityUpdate(
  value: TemplateQualityUpdateValue,
  wabaId: string | undefined,
  signer: WebhookSigner,
): Promise<void> {
  const metaTemplateId =
    value.message_template_id !== undefined
      ? String(value.message_template_id)
      : null;
  if (!metaTemplateId) {
    console.warn('[template-webhook] quality update missing message_template_id:', value);
    return;
  }

  const raw = value.new_quality_score;
  const score =
    raw && ['GREEN', 'YELLOW', 'RED'].includes(raw.toUpperCase())
      ? (raw.toUpperCase() as 'GREEN' | 'YELLOW' | 'RED')
      : null;

  await applyTemplateEvent({
    kind: 'quality update',
    metaTemplateId,
    name: value.message_template_name,
    language: value.message_template_language,
    wabaId,
    signer,
    patch: { qualityScore: score },
  });
}

async function createStubForUnknownTemplate(
  event: TemplateEvent,
  configs: WabaConfig[],
): Promise<void> {
  const where = describeTemplate(event);
  if (!event.name) {
    console.warn(
      `[template-webhook] ${event.kind} for unknown template ${where} — no message_template_name.`,
    );
    return;
  }
  if (configs.length > 1) {
    console.warn(
      `[template-webhook] ${event.kind} for unknown template ${where} — ${configs.length} matching configs.`,
    );
    return;
  }

  const config = configs[0];
  try {
    await createMessageTemplate(config.account_id, config.user_id, {
      metaTemplateId: event.metaTemplateId,
      name: event.name,
      language: event.language || DEFAULT_TEMPLATE_LANGUAGE,
      bodyText: STUB_BODY_TEXT,
      status: event.patch.status,
      rejectionReason: event.patch.rejectionReason ?? null,
      qualityScore: event.patch.qualityScore ?? null,
    });
  } catch (err) {
    if (err instanceof AccountConflictError) {
      await updateTemplateInAccounts(event, configs);
      return;
    }
    console.error(
      `[template-webhook] ${event.kind} stub insert failed:`,
      err instanceof Error ? err.message : err,
    );
  }
}

function handleComponentsUpdate(value: TemplateComponentsUpdateValue): void {
  console.info(
    '[template-webhook] components updated by Meta for template',
    value.message_template_id,
    value.message_template_name,
    '— run "Sync from Meta" in Settings to pull the new components.',
  );
}
