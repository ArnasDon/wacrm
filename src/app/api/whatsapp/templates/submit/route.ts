import { NextResponse } from 'next/server'
import {
  ForbiddenError,
  UnauthorizedError,
  toErrorResponse,
} from '@/lib/auth/account'
import {
  createMessageTemplate,
  findMessageTemplateByNameLanguage,
  updateMessageTemplate,
  type TemplateStatus,
} from '@/lib/db/repositories/whatsapp.repo'
import { submitMessageTemplate } from '@/lib/whatsapp/meta-api'
import {
  validateTemplatePayload,
  type TemplatePayload,
} from '@/lib/whatsapp/template-validators'
import { buildMetaTemplatePayload } from '@/lib/whatsapp/template-components'
import { ensureMediaHeaderHandle } from '@/lib/whatsapp/template-header-handle'
import { normalizeStatus } from '@/lib/whatsapp/template-status-normalize'
import {
  isTemplatesDryRun,
  loadWabaCredentials,
  readTemplatePayload,
  requireTemplateAdmin,
  templatePayloadRepoFields,
} from '@/lib/whatsapp/template-route-helpers'
import { getT } from '@/lib/i18n/translate'

const t = getT('Api')

function isUnsubmittedDraft(existing: {
  status: string | null
  meta_template_id: string | null
}) {
  return existing.meta_template_id === null && (existing.status ?? 'DRAFT') === 'DRAFT'
}

async function saveTemplateRow(
  accountId: string,
  existingDraftId: string | null,
  userId: string,
  payload: TemplatePayload,
  extras: {
    status: TemplateStatus
    metaTemplateId: string | null
    submissionError: string | null
  },
) {
  const fields = {
    category: payload.category,
    ...templatePayloadRepoFields(payload),
    status: extras.status,
    metaTemplateId: extras.metaTemplateId,
    submissionError: extras.submissionError,
    rejectionReason: null,
    lastSubmittedAt: new Date(),
  }
  if (existingDraftId) {
    return updateMessageTemplate(accountId, existingDraftId, fields)
  }
  return createMessageTemplate(accountId, userId, {
    name: payload.name,
    language: payload.language,
    ...fields,
  })
}

export async function POST(request: Request) {
  try {
    const auth = await requireTemplateAdmin()
    if (!auth.ok) return auth.response
    const { accountId, userId } = auth.ctx

    const body = await readTemplatePayload(request)
    if (!body.ok) return body.response
    const payload = body.payload

    if (payload.category === 'Authentication') {
      return NextResponse.json({ error: t('templates.authNotSupported') }, { status: 400 })
    }

    try {
      validateTemplatePayload(payload)
    } catch (e) {
      return NextResponse.json(
        { error: e instanceof Error ? e.message : t('templates.validationFailed') },
        { status: 400 },
      )
    }

    const existing = await findMessageTemplateByNameLanguage(
      accountId,
      payload.name,
      payload.language,
    )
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

    const dryRun = isTemplatesDryRun()
    let metaTemplateId: string
    let metaStatus: string

    if (dryRun) {
      metaTemplateId = `dry-run-${crypto.randomUUID()}`
      metaStatus = 'PENDING'
    } else {
      const creds = await loadWabaCredentials(accountId)
      if (!creds.ok) return creds.response
      const { wabaId, accessToken } = creds

      try {
        await ensureMediaHeaderHandle(payload, accessToken, accountId)
      } catch (e) {
        return NextResponse.json(
          { error: e instanceof Error ? e.message : t('templates.headerUploadFailed') },
          { status: 400 },
        )
      }

      const metaPayload = buildMetaTemplatePayload(payload)
      try {
        const meta = await submitMessageTemplate({
          wabaId,
          accessToken,
          payload: metaPayload,
        })
        metaTemplateId = meta.id
        metaStatus = meta.status
      } catch (e) {
        const message = e instanceof Error ? e.message : t('templates.metaSubmitFailed')
        await saveTemplateRow(accountId, existingDraftId, userId, payload, {
          status: 'DRAFT',
          metaTemplateId: null,
          submissionError: message,
        })
        const isRateLimit = /\b429\b/.test(message)
        return NextResponse.json(
          { error: isRateLimit ? t('templates.rateLimit') : message },
          { status: isRateLimit ? 429 : 502 },
        )
      }
    }

    let row
    try {
      row = await saveTemplateRow(accountId, existingDraftId, userId, payload, {
        status: normalizeStatus(metaStatus) as TemplateStatus,
        metaTemplateId,
        submissionError: null,
      })
    } catch (saveErr) {
      return NextResponse.json(
        {
          error: t('templates.submittedSaveFailed', {
            message: saveErr instanceof Error ? saveErr.message : 'Save failed',
          }),
          meta_template_id: metaTemplateId,
        },
        { status: 500 },
      )
    }

    return NextResponse.json({ success: true, template: row, dry_run: dryRun })
  } catch (error) {
    if (error instanceof UnauthorizedError || error instanceof ForbiddenError) {
      return toErrorResponse(error)
    }
    console.error('Error submitting template:', error)
    return NextResponse.json(
      { error: error instanceof Error ? error.message : t('templates.submitFailed') },
      { status: 500 },
    )
  }
}
