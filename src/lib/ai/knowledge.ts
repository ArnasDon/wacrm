import type { SupabaseClient } from '@supabase/supabase-js'
import { AiError, type AiConfig } from './types'
import { chunkText } from './chunk'
import { loadEmbeddingsKey } from './config'
import { embedTexts, toVectorLiteral } from './embeddings'

// ============================================================
// Knowledge base: ingest (chunk + optionally embed) and hybrid
// retrieve (semantic when an embeddings key is present, combined with
// lexical full-text search).
// ============================================================

interface MatchRow {
  id: string
  content: string
}

// plainto_tsquery requires EVERY word to match, including greetings and typos.
// The database ignores accents and reduces plurals on both sides. Keep that precise search first, then
// retry a bounded set of meaningful terms when it returns no matches.
const LEXICAL_STOP_WORDS = new Set(
  ('a al algo alguna algunas alguno algunos ante con como cómo cual cuál cuales cuáles ' +
    'cuando cuándo de del desde donde dónde el ella ellas ellos en es esa esas ese esos ' +
    'esta estas este estos favor gracias hay hola la las le les lo los me mi mis nos ' +
    'o para pero por puede pueden puedes que qué quiero quisiera se si sí sin sobre ' +
    'su sus te tiene tienen tienes tu tus un una unas unos usted ustedes y ya ' +
    'buen buenos buena buenas dia día dias días tarde tardes noche noches ' +
    'the a an and are can could do does for have i in is it me my of on please ' +
    'tell that this to want what which with you your').split(/\s+/),
)

function lexicalFallbackTerms(query: string): string[] {
  const words = query.toLowerCase().normalize('NFC').match(/[\p{L}\p{N}]+/gu) ?? []
  return [...new Set(words.filter((word) => word.length >= 3 && !LEXICAL_STOP_WORDS.has(word)))].slice(0, 6)
}

/**
 * (Re)build the chunks for one document: chunk, embed when the account has an
 * embeddings key, and only then swap the old chunks for the new ones in one
 * transaction. Until the swap the AI keeps answering with the previous text,
 * and a failed swap leaves it in place. Runs under whatever client the caller
 * passes (service-role for ingest routes).
 *
 * A failed embedding does not stop the swap: the text is stored without
 * vectors, so word search finds it and `embedPendingChunks` completes it
 * later. The error is rethrown afterwards so the route can say so.
 */
export async function ingestDocument(
  db: SupabaseClient,
  accountId: string,
  config: Pick<AiConfig, 'embeddingsApiKey'>,
  documentId: string,
  content: string,
): Promise<void> {
  const chunks = chunkText(content)

  let embeddings: number[][] | null = null
  let embedError: unknown = null
  if (config.embeddingsApiKey && chunks.length > 0) {
    try {
      embeddings = await embedTexts(config.embeddingsApiKey, chunks)
    } catch (err) {
      embedError = err
    }
  }

  const { error } = await db.rpc('replace_ai_knowledge_chunks', {
    p_account: accountId,
    p_document: documentId,
    p_chunks: chunks.map((content, i) => ({
      content,
      embedding: embeddings ? toVectorLiteral(embeddings[i]) : null,
    })),
  })
  if (error) throw error

  if (embedError) throw embedError
}

const EMBEDDING_BACKLOG_BATCH = 32

/**
 * Embed stored chunks that still lack a vector: a provider limit during
 * ingest, or text older than the account's key. One account and one batch per
 * call. The claim spaces out the attempts. Returns how many were completed.
 */
export async function embedPendingChunks(db: SupabaseClient): Promise<number> {
  const { data, error } = await db.rpc('claim_ai_embedding_backlog', { p_limit: EMBEDDING_BACKLOG_BATCH })
  if (error) throw error
  const rows = (data ?? []) as Array<{ account_id: string; id: string; content: string }>
  if (rows.length === 0) return 0
  const accountId = rows[0].account_id
  const { key } = await loadEmbeddingsKey(db, accountId)
  if (!key) return 0
  const embeddings = await embedTexts(key, rows.map((row) => row.content))
  const { error: saveError } = await db.rpc('save_ai_embeddings', {
    p_account: accountId,
    p_rows: rows.map((row, i) => ({ id: row.id, embedding: toVectorLiteral(embeddings[i]) })),
  })
  if (saveError) throw saveError
  return rows.length
}

/** Places kept for word matches that the semantic search left out. */
const LEXICAL_RESERVE = 2

/**
 * Retrieve up to `k` knowledge excerpts relevant to `queryText`.
 *
 * Semantic-primary when an embeddings key is configured (embed the
 * query → cosine-nearest chunks). Semantic search always fills `k`, however
 * far the matches are, and cannot see chunks without a vector, so a couple of
 * places are kept for lexical full-text matches. Lexical-only when there's no
 * key. Best-effort: any failure (no KB, embedding error, RPC error) degrades
 * to fewer or zero results and never throws into the draft / auto-reply path.
 */
export async function retrieveKnowledge(
  db: SupabaseClient,
  accountId: string,
  config: Pick<AiConfig, 'embeddingsApiKey'>,
  queryText: string | (() => Promise<string>),
  k = 5,
): Promise<string[]> {
  if (k <= 0 || (typeof queryText === 'string' && !queryText.trim())) return []

  // Skip everything when the account has no knowledge base — otherwise
  // every draft / auto-reply would pay for a query embedding + two RPCs
  // just to get []. One cheap indexed COUNT (head, no rows) instead of a
  // paid embeddings call on the hot path.
  try {
    const { count, error } = await db
      .from('ai_knowledge_chunks')
      .select('id', { count: 'exact', head: true })
      .eq('account_id', accountId)
    if (error || !count) return []
  } catch {
    return []
  }

  const query = (typeof queryText === 'string' ? queryText : await queryText()).trim()
  if (!query) return []

  const [semantic, lexical] = await Promise.all([
    config.embeddingsApiKey ? searchByMeaning(db, accountId, config.embeddingsApiKey, query, k) : [],
    searchByWords(db, accountId, query, k),
  ])

  const found = new Set(semantic.map((row) => row.id))
  const onlyLexical = lexical.filter((row) => !found.has(row.id))
  const reserved = Math.min(LEXICAL_RESERVE, Math.floor(k / 2), onlyLexical.length)
  return [...semantic.slice(0, k - reserved), ...onlyLexical].slice(0, k).map((row) => row.content)
}

async function searchByMeaning(
  db: SupabaseClient, accountId: string, apiKey: string, query: string, k: number,
): Promise<MatchRow[]> {
  try {
    const [queryEmbedding] = await embedTexts(apiKey, [query])
    if (!queryEmbedding) return []
    const { data, error } = await db.rpc('match_ai_knowledge_semantic', {
      p_account_id: accountId,
      p_query_embedding: toVectorLiteral(queryEmbedding),
      p_match_count: k,
    })
    return !error && Array.isArray(data) ? data as MatchRow[] : []
  } catch (err) {
    console.error('[ai knowledge] semantic retrieval failed, falling back to FTS:', errorCode(err))
    return []
  }
}

async function searchByWords(
  db: SupabaseClient, accountId: string, query: string, k: number,
): Promise<MatchRow[]> {
  const match = async (text: string) => {
    const { data, error } = await db.rpc('match_ai_knowledge_fts', {
      p_account_id: accountId,
      p_query: text,
      p_match_count: k,
    })
    return !error && Array.isArray(data) ? data as MatchRow[] : null
  }
  try {
    const exact = await match(query)
    if (!exact || exact.length > 0) return exact ?? []

    // A single-term query has already been tried above.
    const terms = lexicalFallbackTerms(query).filter((term) => term !== query.toLowerCase().trim())
    const results = await Promise.all(terms.map(match))
    const ranked = new Map<string, MatchRow & { matchedTerms: number }>()
    for (const row of results.flatMap((rows) => rows ?? [])) {
      const previous = ranked.get(row.id)
      if (previous) previous.matchedTerms++
      else ranked.set(row.id, { ...row, matchedTerms: 1 })
    }
    // Prefer excerpts matching several terms; preserve RPC order on ties.
    return [...ranked.values()].sort((a, b) => b.matchedTerms - a.matchedTerms)
  } catch (err) {
    console.error('[ai knowledge] lexical retrieval failed:', errorCode(err))
    return []
  }
}

/** The query and the excerpts belong to the customer and the company. */
function errorCode(err: unknown): string {
  return err instanceof AiError ? err.code : 'unexpected_error'
}
