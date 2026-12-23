import { NextResponse } from 'next/server'
import { requireRole, toErrorResponse } from '@/lib/auth/account'
import { listKnowledgeDocumentsWithContent } from '@/lib/db/repositories/ai.repo'
import { checkRateLimit, rateLimitResponse, RATE_LIMITS } from '@/lib/rate-limit'
import { loadDecryptedEmbeddingsKey, reindexKnowledgeDocument } from '@/lib/ai/mongo-helpers'
import { AiError } from '@/lib/ai/types'
import { getT } from '@/lib/i18n/translate'

const t = getT('Api')

export async function POST() {
  try {
    const { accountId, userId } = await requireRole('admin')
    const limit = checkRateLimit(`ai-kb-reindex:${userId}`, RATE_LIMITS.adminAction)
    if (!limit.success) return rateLimitResponse(limit)

    const docs = await listKnowledgeDocumentsWithContent(accountId)
    const { key: embeddingsApiKey, corrupt } = await loadDecryptedEmbeddingsKey(accountId)
    if (corrupt) {
      return NextResponse.json(
        { success: false, reindexed: 0, error: t('ai.knowledge.reindexKeyCorrupt') },
        { status: 200 },
      )
    }

    let reindexed = 0
    const failed: string[] = []
    const keywordOnly: string[] = []
    for (const doc of docs) {
      try {
        const result = await reindexKnowledgeDocument(
          accountId,
          embeddingsApiKey,
          doc.id,
          doc.content,
        )
        reindexed += 1
        if (result.keywordOnly) {
          keywordOnly.push(doc.id)
          console.error(`[ai/knowledge/reindex] doc ${doc.id} keyword-only:`, describeError(result.embedError))
        }
      } catch (err) {
        failed.push(doc.id)
        console.error(`[ai/knowledge/reindex] doc ${doc.id} failed:`, describeError(err))
      }
    }

    return NextResponse.json({
      success: failed.length === 0,
      reindexed,
      total: docs.length,
      failed,
      keyword_only: keywordOnly,
    })
  } catch (err) {
    return toErrorResponse(err)
  }
}

function describeError(err: unknown): string {
  return err instanceof AiError ? err.message : String(err)
}
