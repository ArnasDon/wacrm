import { NextResponse, after } from 'next/server'
import {
  getCurrentAccount,
  requireRole,
  toErrorResponse,
} from '@/lib/auth/account'
import { checkRateLimit, rateLimitResponse, RATE_LIMITS } from '@/lib/rate-limit'
import { loadEmbeddingsConfig } from '@/lib/ai/config'
import { getKnowledgeIndexStatus } from '@/lib/ai/knowledge'
import {
  executeReindexJob,
  getLatestReindexJob,
  startReindexJob,
} from '@/lib/ai/reindex'
import { supabaseAdmin } from '@/lib/ai/admin-client'
import { AiError } from '@/lib/ai/types'

export const maxDuration = 60

/**
 * GET /api/ai/knowledge/reindex  (any member)
 *
 * Returns current knowledge-base index provider/model status (including
 * whether reindexing is required) and the latest tracked reindex job.
 */
export async function GET() {
  try {
    const { supabase, accountId } = await getCurrentAccount()
    const { config, index } = await loadEmbeddingsConfig(supabase, accountId)
    const [indexStatus, latestJob] = await Promise.all([
      getKnowledgeIndexStatus(supabase, accountId, config, index),
      getLatestReindexJob(supabase, accountId),
    ])
    return NextResponse.json({ indexStatus, latestJob })
  } catch (err) {
    return toErrorResponse(err)
  }
}

/**
 * POST /api/ai/knowledge/reindex  (admin+)
 *
 * Starts a tracked, staged reindex job using the account's configured
 * embedding provider/model/key. Prevents conflicting concurrent runs,
 * embeds batches into staging inside `after()`, and commits atomically
 * only when all documents succeed.
 */
export async function POST() {
  try {
    const { supabase, accountId, userId } = await requireRole('admin')
    const limit = checkRateLimit(
      `ai-kb-reindex:${userId}`,
      RATE_LIMITS.adminAction,
    )
    if (!limit.success) return rateLimitResponse(limit)

    const { config, corrupt } = await loadEmbeddingsConfig(supabase, accountId)
    if (corrupt) {
      return NextResponse.json(
        {
          error:
            'Your embeddings key could not be decrypted (check ENCRYPTION_KEY, then re-enter the key in Settings → AI Assistant).',
          code: 'key_decrypt_failed',
        },
        { status: 400 },
      )
    }
    if (!config) {
      return NextResponse.json(
        {
          error:
            'Configure an embeddings key in Settings → AI Assistant before reindexing.',
          code: 'missing_embeddings_key',
        },
        { status: 400 },
      )
    }

    const { job, docsWithChunks } = await startReindexJob(supabase, {
      accountId,
      userId,
      embeddingConfig: config,
    })

    const adminDb = supabaseAdmin()
    after(async () => {
      try {
        await executeReindexJob(adminDb, {
          jobId: job.id,
          accountId,
          embeddingConfig: config,
          docsWithChunks,
        })
      } catch (err) {
        console.error('[ai/knowledge/reindex] background job failed:', err)
      }
    })

    return NextResponse.json({ success: true, started: true, job }, { status: 202 })
  } catch (err) {
    if (err instanceof AiError) {
      return NextResponse.json(
        { error: err.message, code: err.code },
        { status: err.status },
      )
    }
    return toErrorResponse(err)
  }
}
