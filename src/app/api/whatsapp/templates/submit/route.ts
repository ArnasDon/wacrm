import { NextResponse } from 'next/server'
import type { SupabaseClient } from '@supabase/supabase-js'
import {
  ForbiddenError,
  UnauthorizedError,
  requireRole,
  toErrorResponse,
} from '@/lib/auth/account'
import { decrypt } from '@/lib/whatsapp/encryption'
import { submitMessageTemplate } from '@/lib/whatsapp/meta-api'
import {
  validateTemplatePayload,
  type TemplatePayload,
} from '@/lib/whatsapp/template-validators'
import { buildMetaTemplatePayload } from '@/lib/whatsapp/template-components'
import { ensureMediaHeaderHandle } from '@/lib/whatsapp/template-header-handle'
import { normalizeStatus } from '@/lib/whatsapp/template-status-normalize'
import { checkRateLimit, rateLimitResponse, RATE_LIMITS } from '@/lib/rate-limit'
import { getT } from '@/lib/i18n/translate'
import { localTemplateId } from '@/lib/whatsapp/evolution/template' // AG LABS
import { whatsappProviderOf } from '@/lib/whatsapp/evolution/provider' // AG LABS

const t = getT('Api')

function buildTemplateRow(
  accountId: string,
  payload: TemplatePayload,
  extras: {
    status: 'DRAFT' | string
    metaTemplateId: string | null
    submissionError: string | null
  },
) {
  return {
    // Account tenancy — required NOT NULL on message_templates as
    // of migration 017. Without this an INSERT throws on the
    // not-null constraint.
    account_id: accountId,
    name: payload.name,
    category: payload.category,
    language: payload.language,
    header_type: payload.header_type ?? null,
    header_content: payload.header_content ?? null,
    header_media_url: payload.header_media_url ?? null,
    header_handle: payload.header_handle ?? null,
    body_text: payload.body_text,
    footer_text: payload.footer_text ?? null,
    buttons: payload.buttons ?? null,
    sample_values: payload.sample_values ?? null,
    status: extras.status,
    meta_template_id: extras.metaTemplateId,
    submission_error: extras.submissionError,
    // Clear stale rejection_reason whenever we re-submit; the
    // webhook will set it again if Meta still rejects.
    rejection_reason: extras.submissionError ? null : null,
    last_submitted_at: new Date().toISOString(),
  }
}

type ExistingTemplate = {
  id: string
  status: string | null
  meta_template_id: string | null
}

function isUnsubmittedDraft(existing: ExistingTemplate) {
  return existing.meta_template_id === null && (existing.status ?? 'DRAFT') === 'DRAFT'
}

async function findExistingTemplate(
  supabase: SupabaseClient,
  accountId: string,
  payload: TemplatePayload,
) {
  return supabase
    .from('message_templates')
    .select('id, status, meta_template_id')
    .eq('account_id', accountId)
    .eq('name', payload.name)
    .eq('language', payload.language)
    .maybeSingle<ExistingTemplate>()
}

async function saveTemplateRow(
  supabase: SupabaseClient,
  existingDraftId: string | null,
  userId: string,
  row: ReturnType<typeof buildTemplateRow>,
) {
  if (existingDraftId) {
    return supabase
      .from('message_templates')
      .update(row)
      .eq('id', existingDraftId)
      .eq('account_id', row.account_id)
      .is('meta_template_id', null)
      .select()
      .single()
  }
  return supabase
    .from('message_templates')
    .insert({ ...row, user_id: userId })
    .select()
    .single()
}

/**
 * Submit a template to Meta for approval AND persist it locally.
 *
 * Auth → fetch whatsapp_config → validate → (DRY_RUN short-circuit) →
 * POST to Meta → insert the local row, or update the caller's own
 * unsubmitted DRAFT, with
 * status, meta_template_id, sample_values, last_submitted_at.
 *
 * When WHATSAPP_TEMPLATES_DRY_RUN=true, we skip the network call and
 * insert a row with a synthetic `dry-run-<uuid>` meta_template_id so
 * CI / local dev can exercise the full UI without a real Meta App.
 *
 * On the Meta side this is a one-way trip — a row can only be
 * submitted; editing or deleting requires hsm_id and lives in PR 4.
 */
export async function POST(request: Request) {
  try {
    // Message templates are settings-class data: `canEditSettings` and the
    // message_templates_insert/update RLS policies (migration 017) both
    // require 'admin'. Resolving account_id off the profile only proved
    // membership, so a viewer or agent could push a template to Meta for
    // approval — an external side effect RLS can't roll back — before the
    // local upsert was refused.
    const { supabase, accountId, userId } = await requireRole('admin')

    const limit = checkRateLimit(`whatsapp-admin:${userId}`, RATE_LIMITS.whatsappAdmin)
    if (!limit.success) return rateLimitResponse(limit)

    let payload: TemplatePayload
    try {
      payload = (await request.json()) as TemplatePayload
    } catch {
      return NextResponse.json({ error: t('templates.invalidJsonBody') }, { status: 400 })
    }

    if (payload.category === 'Authentication') {
      return NextResponse.json(
        {
          error:
            t('templates.authNotSupported'),
        },
        { status: 400 },
      )
    }

    try {
      validateTemplatePayload(payload)
    } catch (e) {
      return NextResponse.json(
        { error: e instanceof Error ? e.message : t('templates.validationFailed') },
        { status: 400 },
      )
    }

    const { data: existing, error: existingErr } = await findExistingTemplate(
      supabase,
      accountId,
      payload,
    )
    if (existingErr) {
      return NextResponse.json({ error: t('templates.submitFailed') }, { status: 500 })
    }
    if (existing && !isUnsubmittedDraft(existing)) {
      return NextResponse.json(
        {
          error: t('templates.alreadyExists', {
            name: payload.name,
            language: payload.language,
          }),
        },
        { status: 409 },
      )
    }
    const existingDraftId = existing?.id ?? null

    const dryRun =
      process.env.WHATSAPP_TEMPLATES_DRY_RUN === 'true' ||
      process.env.WHATSAPP_TEMPLATES_DRY_RUN === '1'

    let metaTemplateId: string
    let metaStatus: string

    if (dryRun) {
      metaTemplateId = `dry-run-${crypto.randomUUID()}`
      metaStatus = 'PENDING'
    } else if (await isEvolutionAccount(supabase, accountId)) {
      // AG LABS: no Meta approval on Evolution; a saved template is ready.
      metaTemplateId = localTemplateId()
      metaStatus = 'APPROVED'
    } else {
      const { data: config, error: configError } = await supabase
        .from('whatsapp_config')
        .select('*')
        .eq('account_id', accountId)
        .single()
      if (configError || !config) {
        return NextResponse.json(
          {
            error:
              t('common.whatsappNotConfiguredConnect'),
          },
          { status: 400 },
        )
      }
      if (!config.waba_id) {
        return NextResponse.json(
          {
            error:
              t('common.wabaIdMissing'),
          },
          { status: 400 },
        )
      }

      const accessToken = decrypt(config.access_token)

      // Media headers (image/video/document) need a Resumable-Upload
      // handle (Meta rejects a plain URL at creation). Derive it from
      // header_media_url before building the payload. Surfaces a 400 with
      // an actionable message (missing META_APP_ID, unreachable URL,
      // wrong type/size).
      try {
        await ensureMediaHeaderHandle(payload, accessToken)
      } catch (e) {
        return NextResponse.json(
          { error: e instanceof Error ? e.message : t('templates.headerUploadFailed') },
          { status: 400 },
        )
      }

      const metaPayload = buildMetaTemplatePayload(payload)
      try {
        const meta = await submitMessageTemplate({
          wabaId: config.waba_id,
          accessToken,
          payload: metaPayload,
        })
        metaTemplateId = meta.id
        metaStatus = meta.status
      } catch (e) {
        const message = e instanceof Error ? e.message : t('templates.metaSubmitFailed')
        // Persist the failure so the user can retry; row stays DRAFT
        // until they fix and re-submit.
        await saveTemplateRow(
          supabase,
          existingDraftId,
          userId,
          buildTemplateRow(accountId, payload, {
            status: 'DRAFT',
            metaTemplateId: null,
            submissionError: message,
          }),
        )
        const isRateLimit = /\b429\b/.test(message)
        return NextResponse.json(
          {
            error: isRateLimit
              ? t('templates.rateLimit')
              : message,
          },
          { status: isRateLimit ? 429 : 502 },
        )
      }
    }

    const { data: row, error: saveErr } = await saveTemplateRow(
      supabase,
      existingDraftId,
      userId,
      buildTemplateRow(accountId, payload, {
        status: normalizeStatus(metaStatus),
        metaTemplateId,
        submissionError: null,
      }),
    )

    if (saveErr) {
      // The submit succeeded on Meta's side but we failed to persist
      // locally. That's a data-drift state — surface the meta_template_id
      // so the user can recover via "Sync from Meta".
      return NextResponse.json(
        {
          error: t('templates.submittedSaveFailed', { message: saveErr.message }),
          meta_template_id: metaTemplateId,
        },
        { status: 500 },
      )
    }

    return NextResponse.json({
      success: true,
      template: row,
      dry_run: dryRun,
    })
  } catch (error) {
    // Auth failures map to 401/403. Handled before the generic branch
    // below, which surfaces `error.message` as a 500 — reporting "you
    // aren't an admin" as a template submission failure would send the
    // user chasing the wrong problem.
    if (
      error instanceof UnauthorizedError ||
      error instanceof ForbiddenError
    ) {
      return toErrorResponse(error)
    }
    console.error('Error submitting template:', error)
    return NextResponse.json(
      {
        error:
          error instanceof Error ? error.message : t('templates.submitFailed'),
      },
      { status: 500 },
    )
  }
}

// AG LABS: true when the account's WhatsApp is connected through Evolution.
async function isEvolutionAccount(
  supabase: Awaited<ReturnType<typeof requireRole>>['supabase'],
  accountId: string,
): Promise<boolean> {
  const { data } = await supabase
    .from('whatsapp_config')
    .select('phone_number_id, provider')
    .eq('account_id', accountId)
    .maybeSingle()
  return !!data && whatsappProviderOf(data) === 'evolution'
}
