import { NextResponse } from 'next/server'
import {
  getCurrentAccount,
  requireRole,
  toErrorResponse,
} from '@/lib/auth/account'
import {
  deleteKnowledgeDocument,
  getAiConfig,
  getKnowledgeDocumentById,
  replaceKnowledgeDocumentChunks,
  updateKnowledgeDocument,
} from '@/lib/db/repositories/ai.repo'
import { checkRateLimit, rateLimitResponse, RATE_LIMITS } from '@/lib/rate-limit'
import { chunkText } from '@/lib/ai/chunk'
import { embedTexts } from '@/lib/ai/embeddings'
import { decrypt } from '@/lib/whatsapp/encryption'
import { AiError } from '@/lib/ai/types'
import { getT } from '@/lib/i18n/translate'

const t = getT('Api')

type Params = { params: Promise<{ id: string }> }

export async function GET(_request: Request, { params }: Params) {
  try {
    const { accountId } = await getCurrentAccount()
    const { id } = await params
    const doc = await getKnowledgeDocumentById(accountId, id)
    if (!doc) return NextResponse.json({ error: t('common.notFound') }, { status: 404 })
    return NextResponse.json(doc)
  } catch (err) {
    return toErrorResponse(err)
  }
}

export async function PATCH(request: Request, { params }: Params) {
  try {
    const { accountId, userId } = await requireRole('admin')
    const limit = checkRateLimit(`ai-kb:${userId}`, RATE_LIMITS.adminAction)
    if (!limit.success) return rateLimitResponse(limit)

    const { id } = await params
    const body = await request.json().catch(() => null)
    const title = typeof body?.title === 'string' ? body.title.trim() : undefined
    const content = typeof body?.content === 'string' ? body.content.trim() : undefined
    if (title === undefined && content === undefined) {
      return NextResponse.json({ error: t('ai.knowledge.nothingToUpdate') }, { status: 400 })
    }
    if (title !== undefined && !title) {
      return NextResponse.json({ error: t('common.titleEmpty') }, { status: 400 })
    }
    if (content !== undefined && !content) {
      return NextResponse.json({ error: t('ai.knowledge.contentEmpty') }, { status: 400 })
    }

    const updated = await updateKnowledgeDocument(accountId, id, { title, content })
    if (!updated) return NextResponse.json({ error: t('common.notFound') }, { status: 404 })

    if (content !== undefined) {
      const cfg = await getAiConfig(accountId)
      let embeddingsApiKey: string | null = null
      let corrupt = false
      if (cfg?.embeddings_api_key) {
        try {
          embeddingsApiKey = decrypt(cfg.embeddings_api_key)
        } catch {
          corrupt = true
        }
      }
      const rawChunks = chunkText(content)
      let embeddings: (number[] | null)[] = rawChunks.map(() => null)
      let keywordOnly = false
      let embedError: unknown = null

      if (embeddingsApiKey && rawChunks.length > 0) {
        try {
          embeddings = await embedTexts(embeddingsApiKey, rawChunks)
        } catch (err) {
          keywordOnly = true
          embedError = err
        }
      }

      await replaceKnowledgeDocumentChunks(
        accountId,
        id,
        rawChunks.map((c, idx) => ({ content: c, embedding: embeddings[idx] ?? null })),
      )

      if (keywordOnly) {
        const message =
          embedError instanceof AiError ? embedError.message : t('ai.knowledge.indexingFailed')
        console.error('[ai/knowledge/[id] PATCH] embedding error:', embedError)
        return NextResponse.json({
          success: true,
          keyword_only: true,
          warning: t('ai.knowledge.updatedIndexFailed', { message }),
        })
      }
      if (corrupt) {
        return NextResponse.json({
          success: true,
          warning: t('ai.knowledge.updatedKeywordOnly'),
        })
      }
    }

    return NextResponse.json({ success: true })
  } catch (err) {
    return toErrorResponse(err)
  }
}

export async function DELETE(_request: Request, { params }: Params) {
  try {
    const { accountId } = await requireRole('admin')
    const { id } = await params
    await deleteKnowledgeDocument(accountId, id)
    return NextResponse.json({ success: true })
  } catch (err) {
    return toErrorResponse(err)
  }
}
