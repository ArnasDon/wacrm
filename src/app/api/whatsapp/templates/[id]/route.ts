import { NextResponse } from 'next/server'
import {
  ForbiddenError,
  UnauthorizedError,
  toErrorResponse,
} from '@/lib/auth/account'
import {
  deleteMessageTemplate as deleteTemplateRow,
  getMessageTemplateById,
  getWhatsappConfig,
  updateMessageTemplate,
} from '@/lib/db/repositories/whatsapp.repo'
import { decrypt } from '@/lib/whatsapp/encryption'
import {
  deleteMessageTemplate,
  editMessageTemplate,
} from '@/lib/whatsapp/meta-api'
import { validateTemplatePayload } from '@/lib/whatsapp/template-validators'
import { buildMetaTemplatePayload } from '@/lib/whatsapp/template-components'
import { ensureMediaHeaderHandle } from '@/lib/whatsapp/template-header-handle'
import { canEditTemplateCategory } from '@/lib/whatsapp/template-category-edit'
import {
  isTemplatesDryRun as isDryRun,
  readTemplatePayload,
  requireTemplateAdmin,
  templatePayloadRepoFields,
} from '@/lib/whatsapp/template-route-helpers'
import { getT } from '@/lib/i18n/translate'

const t = getT('Api')
const EDITABLE_STATUSES = new Set(['APPROVED', 'REJECTED', 'PAUSED'])
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

type TemplateIdContext = { params: Promise<{ id: string }> }

async function readTemplateId(
  context: TemplateIdContext,
): Promise<{ ok: true; id: string } | { ok: false; response: NextResponse }> {
  const { id } = await context.params
  if (!UUID_RE.test(id)) {
    return {
      ok: false,
      response: NextResponse.json({ error: t('templates.invalidId') }, { status: 400 }),
    }
  }
  return { ok: true, id }
}

export async function PATCH(request: Request, context: TemplateIdContext) {
  try {
    const parsedId = await readTemplateId(context)
    if (!parsedId.ok) return parsedId.response
    const { id } = parsedId

    const auth = await requireTemplateAdmin()
    if (!auth.ok) return auth.response
    const { accountId } = auth.ctx

    const body = await readTemplatePayload(request)
    if (!body.ok) return body.response
    const payload = body.payload

    const existing = await getMessageTemplateById(accountId, id)
    if (!existing) {
      return NextResponse.json({ error: t('templates.notFound') }, { status: 404 })
    }
    if (!existing.meta_template_id) {
      return NextResponse.json({ error: t('templates.neverSubmitted') }, { status: 400 })
    }
    if (!EDITABLE_STATUSES.has(existing.status)) {
      return NextResponse.json(
        { error: t('templates.statusNotEditable', { status: String(existing.status) }) },
        { status: 400 },
      )
    }
    if (payload.category === 'Authentication') {
      return NextResponse.json({ error: t('templates.authNotEditable') }, { status: 400 })
    }

    try {
      validateTemplatePayload(payload)
    } catch (e) {
      return NextResponse.json(
        { error: e instanceof Error ? e.message : t('templates.validationFailed') },
        { status: 400 },
      )
    }

    const categoryChanged = payload.category !== existing.category
    if (categoryChanged && !canEditTemplateCategory(existing.status)) {
      return NextResponse.json({ error: t('templates.categoryLockedApproved') }, { status: 400 })
    }

    if (!isDryRun()) {
      const config = await getWhatsappConfig(accountId)
      if (!config) {
        return NextResponse.json(
          { error: t('common.whatsappNotConfiguredDot') },
          { status: 400 },
        )
      }
      const accessToken = decrypt(config.access_token)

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
        await editMessageTemplate({
          metaTemplateId: existing.meta_template_id,
          accessToken,
          components: metaPayload.components,
          category: categoryChanged ? metaPayload.category : undefined,
        })
      } catch (e) {
        const message = e instanceof Error ? e.message : t('templates.metaEditFailed')
        await updateMessageTemplate(accountId, id, {
          submissionError: message,
          lastSubmittedAt: new Date(),
        })
        return NextResponse.json({ error: message }, { status: 502 })
      }
    }

    const row = await updateMessageTemplate(accountId, id, {
      category: payload.category,
      ...templatePayloadRepoFields(payload),
      status: 'PENDING',
      submissionError: null,
      rejectionReason: null,
      lastSubmittedAt: new Date(),
    })

    if (!row) {
      return NextResponse.json(
        { error: t('templates.editedSaveFailed', { message: 'not found' }) },
        { status: 500 },
      )
    }

    return NextResponse.json({ success: true, template: row, dry_run: isDryRun() })
  } catch (error) {
    if (error instanceof UnauthorizedError || error instanceof ForbiddenError) {
      return toErrorResponse(error)
    }
    console.error('Error editing template:', error)
    return NextResponse.json(
      { error: error instanceof Error ? error.message : t('templates.editFailed') },
      { status: 500 },
    )
  }
}

export async function DELETE(_request: Request, context: TemplateIdContext) {
  try {
    const parsedId = await readTemplateId(context)
    if (!parsedId.ok) return parsedId.response
    const { id } = parsedId

    const auth = await requireTemplateAdmin()
    if (!auth.ok) return auth.response
    const { accountId } = auth.ctx

    const existing = await getMessageTemplateById(accountId, id)
    if (!existing) {
      return NextResponse.json({ error: t('templates.notFound') }, { status: 404 })
    }

    if (existing.meta_template_id && !isDryRun()) {
      const config = await getWhatsappConfig(accountId)
      if (!config || !config.waba_id) {
        return NextResponse.json({ error: t('templates.notConfiguredDelete') }, { status: 400 })
      }
      const accessToken = decrypt(config.access_token)
      try {
        await deleteMessageTemplate({
          wabaId: config.waba_id,
          accessToken,
          name: existing.name,
          metaTemplateId: existing.meta_template_id,
        })
      } catch (e) {
        const message = e instanceof Error ? e.message : t('templates.metaDeleteFailed')
        return NextResponse.json({ error: message }, { status: 502 })
      }
    }

    const deleted = await deleteTemplateRow(accountId, id)
    if (!deleted) {
      return NextResponse.json(
        { error: t('templates.deletedLocalFailed', { message: 'not found' }) },
        { status: 500 },
      )
    }

    return NextResponse.json({ success: true, dry_run: isDryRun() })
  } catch (error) {
    if (error instanceof UnauthorizedError || error instanceof ForbiddenError) {
      return toErrorResponse(error)
    }
    console.error('Error deleting template:', error)
    return NextResponse.json(
      { error: error instanceof Error ? error.message : t('templates.deleteFailed') },
      { status: 500 },
    )
  }
}
