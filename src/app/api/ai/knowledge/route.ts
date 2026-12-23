import { NextResponse } from 'next/server'
import {
  getCurrentAccount,
  requireRole,
  toErrorResponse,
} from '@/lib/auth/account'
import {
  createKnowledgeDocumentWithChunks,
  getAiConfig,
  listKnowledgeDocuments,
} from '@/lib/db/repositories/ai.repo'
import { checkRateLimit, rateLimitResponse, RATE_LIMITS } from '@/lib/rate-limit'
import { chunkText } from '@/lib/ai/chunk'
import { embedTexts } from '@/lib/ai/embeddings'
import { decrypt } from '@/lib/whatsapp/encryption'
import { AiError } from '@/lib/ai/types'
import { getT } from '@/lib/i18n/translate'

const t = getT('Api')

async function resolveEmbeddingsKey(accountId: string): Promise<{
  key: string | null
  corrupt: boolean
}> {
  const cfg = await getAiConfig(accountId)
  if (!cfg?.embeddings_api_key) return { key: null, corrupt: false }
  try {
    return { key: decrypt(cfg.embeddings_api_key), corrupt: false }
  } catch {
    return { key: null, corrupt: true }
  }
}

export async function GET() {
  try {
    const { accountId } = await getCurrentAccount()
    const documents = await listKnowledgeDocuments(accountId)
    return NextResponse.json({ documents })
  } catch (err) {
    return toErrorResponse(err)
  }
}

export async function POST(request: Request) {
  try {
    const { accountId, userId } = await requireRole('admin')
    const limit = checkRateLimit(`ai-kb:${userId}`, RATE_LIMITS.adminAction)
    if (!limit.success) return rateLimitResponse(limit)

    const body = await request.json().catch(() => null)
    const title = typeof body?.title === 'string' ? body.title.trim() : ''
    const content = typeof body?.content === 'string' ? body.content.trim() : ''
    if (!title || !content) {
      return NextResponse.json(
        { error: t('ai.knowledge.titleContentRequired') },
        { status: 400 },
      )
    }

    const { key: embeddingsApiKey, corrupt } = await resolveEmbeddingsKey(accountId)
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

    const { document } = await createKnowledgeDocumentWithChunks(accountId, userId, {
      title,
      content,
      chunks: rawChunks.map((c, idx) => ({ content: c, embedding: embeddings[idx] ?? null })),
    })

    if (keywordOnly) {
      const message =
        embedError instanceof AiError ? embedError.message : t('ai.knowledge.indexingFailed')
      console.error('[ai/knowledge POST] embedding error:', embedError)
      return NextResponse.json({
        success: true,
        id: document._id,
        keyword_only: true,
        warning: t('ai.knowledge.savedIndexFailed', { message }),
      })
    }
    if (corrupt) {
      return NextResponse.json({
        success: true,
        id: document._id,
        warning: t('ai.knowledge.savedKeywordOnly'),
      })
    }
    return NextResponse.json({ success: true, id: document._id })
  } catch (err) {
    return toErrorResponse(err)
  }
}
