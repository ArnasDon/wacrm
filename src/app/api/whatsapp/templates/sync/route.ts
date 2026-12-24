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
import { metaApiBase } from '@/lib/whatsapp/meta-version'
import { normalizeStatus } from '@/lib/whatsapp/template-status-normalize'
import type { TemplateButton, TemplateSampleValues } from '@/types'
import {
  loadWabaCredentials,
  requireTemplateAdmin,
} from '@/lib/whatsapp/template-route-helpers'
import { getT } from '@/lib/i18n/translate'

const t = getT('Api')
const META_API_BASE = metaApiBase()

interface MetaButton {
  type: string
  text: string
  url?: string
  phone_number?: string
  example?: string[] | string
}

interface MetaTemplateComponent {
  type: string
  text?: string
  format?: string
  buttons?: MetaButton[]
  example?: {
    header_text?: string[]
    header_handle?: string[]
    body_text?: string[][]
  }
}

interface MetaTemplate {
  id: string
  name: string
  language: string
  status: string
  category: string
  components?: MetaTemplateComponent[]
  quality_score?: { score?: string } | string
}

function normalizeCategory(meta: string): 'Marketing' | 'Utility' | 'Authentication' {
  const upper = meta.toUpperCase()
  if (upper === 'UTILITY') return 'Utility'
  if (upper === 'AUTHENTICATION') return 'Authentication'
  return 'Marketing'
}

function normalizeQualityScore(
  raw: MetaTemplate['quality_score'],
): 'GREEN' | 'YELLOW' | 'RED' | null {
  const score = typeof raw === 'string' ? raw : raw?.score ? String(raw.score) : null
  if (!score) return null
  const upper = score.toUpperCase()
  return upper === 'GREEN' || upper === 'YELLOW' || upper === 'RED'
    ? (upper as 'GREEN' | 'YELLOW' | 'RED')
    : null
}

function parseButtons(metaButtons: MetaButton[] | undefined): TemplateButton[] {
  if (!metaButtons?.length) return []
  const out: TemplateButton[] = []
  for (const b of metaButtons) {
    switch (b.type?.toUpperCase()) {
      case 'QUICK_REPLY':
        out.push({ type: 'QUICK_REPLY', text: b.text })
        break
      case 'URL':
        out.push({
          type: 'URL',
          text: b.text,
          url: b.url ?? '',
          example: Array.isArray(b.example) ? b.example[0] : b.example,
        })
        break
      case 'PHONE_NUMBER':
        out.push({
          type: 'PHONE_NUMBER',
          text: b.text,
          phone_number: b.phone_number ?? '',
        })
        break
      case 'COPY_CODE':
        out.push({
          type: 'COPY_CODE',
          text: b.text,
          example: Array.isArray(b.example) ? b.example[0] ?? '' : b.example ?? '',
        })
        break
    }
  }
  return out
}

function extractSampleValues(
  body: MetaTemplateComponent | undefined,
  header: MetaTemplateComponent | undefined,
): TemplateSampleValues | null {
  const bodySample = body?.example?.body_text?.[0]
  const headerSample = header?.example?.header_text
  if (!bodySample?.length && !headerSample?.length) return null
  const sv: TemplateSampleValues = {}
  if (bodySample?.length) sv.body = bodySample
  if (headerSample?.length) sv.header = headerSample
  return sv
}

export async function POST() {
  try {
    const auth = await requireTemplateAdmin()
    if (!auth.ok) return auth.response
    const { accountId, userId } = auth.ctx

    const creds = await loadWabaCredentials(accountId)
    if (!creds.ok) return creds.response
    const { wabaId, accessToken } = creds

    const metaTemplates: MetaTemplate[] = []
    let nextUrl: string | null =
      `${META_API_BASE}/${wabaId}/message_templates?limit=100&fields=id,name,language,status,category,components,quality_score`
    const PAGE_CAP = 20
    let pageCount = 0

    while (nextUrl && pageCount < PAGE_CAP) {
      pageCount++
      const metaRes: Response = await fetch(nextUrl, {
        headers: { Authorization: `Bearer ${accessToken}` },
      })

      if (!metaRes.ok) {
        let metaErr = t('templates.metaApiStatus', { status: metaRes.status })
        try {
          const body = await metaRes.json()
          if (body?.error?.message) metaErr = body.error.message
        } catch {
          // keep fallback
        }
        return NextResponse.json({ error: metaErr }, { status: 502 })
      }

      const metaBody: { data?: MetaTemplate[]; paging?: { next?: string } } = await metaRes.json()
      if (metaBody.data) metaTemplates.push(...metaBody.data)
      nextUrl = metaBody.paging?.next ?? null
    }

    let inserted = 0
    let updated = 0
    const errors: { name: string; language: string; message: string }[] = []

    for (const tpl of metaTemplates) {
      const body = (tpl.components ?? []).find((c) => c.type === 'BODY')
      const header = (tpl.components ?? []).find((c) => c.type === 'HEADER')
      const footer = (tpl.components ?? []).find((c) => c.type === 'FOOTER')
      const buttons = (tpl.components ?? []).find((c) => c.type === 'BUTTONS')

      const parsedButtons = parseButtons(buttons?.buttons)
      const sampleValues = extractSampleValues(body, header)
      const headerFormat = header?.format?.toUpperCase()
      const headerType =
        headerFormat === 'TEXT' ||
        headerFormat === 'IMAGE' ||
        headerFormat === 'VIDEO' ||
        headerFormat === 'DOCUMENT'
          ? (headerFormat.toLowerCase() as 'text' | 'image' | 'video' | 'document')
          : null

      const fields = {
        category: normalizeCategory(tpl.category),
        headerType,
        headerContent: header?.text ?? null,
        headerHandle: header?.example?.header_handle?.[0] ?? null,
        bodyText: body?.text ?? '',
        footerText: footer?.text ?? null,
        buttons: parsedButtons.length ? parsedButtons : null,
        sampleValues,
        status: normalizeStatus(tpl.status) as TemplateStatus,
        metaTemplateId: tpl.id,
        qualityScore: normalizeQualityScore(tpl.quality_score),
      }

      try {
        const existing = await findMessageTemplateByNameLanguage(
          accountId,
          tpl.name,
          tpl.language,
        )
        if (existing?.id) {
          await updateMessageTemplate(accountId, existing.id, fields)
          updated++
        } else {
          await createMessageTemplate(accountId, userId, {
            name: tpl.name,
            language: tpl.language,
            ...fields,
          })
          inserted++
        }
      } catch (err) {
        errors.push({
          name: tpl.name,
          language: tpl.language,
          message: err instanceof Error ? err.message : 'Save failed',
        })
      }
    }

    return NextResponse.json({
      success: errors.length === 0,
      total: metaTemplates.length,
      inserted,
      updated,
      errors,
      truncated: pageCount >= PAGE_CAP && nextUrl !== null,
    })
  } catch (error) {
    if (error instanceof UnauthorizedError || error instanceof ForbiddenError) {
      return toErrorResponse(error)
    }
    console.error('Error syncing WhatsApp templates:', error)
    return NextResponse.json(
      { error: error instanceof Error ? error.message : t('templates.syncFailed') },
      { status: 500 },
    )
  }
}
