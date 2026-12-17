// ============================================================
// Files of a deleted chat.
//
// The database writes down which ones in the same transaction that deletes
// the chat (migration 085), so a Storage failure never leaves them without a
// trace: the job is repeated until they are gone.
// ============================================================

import { registerHandler } from '@/lib/jobs'
import { supabaseAdmin } from '@/lib/supabase/admin'

/** Written by `release_conversation_data` in migration 085. */
export const DELETE_MEDIA_JOB = 'storage.delete'

const BUCKET = 'chat-media'
const MINUTE = 60_000

/**
 * Object name for a path as it appears in a public URL, or null when it is
 * not inside this account's folder.
 */
export function objectName(path: string, accountId: string): string | null {
  let name: string
  try {
    name = decodeURIComponent(path)
  } catch {
    return null
  }
  const [folder, ...rest] = name.split('/')
  if (folder !== `account-${accountId}` || rest.length === 0) return null
  return rest.some((part) => part === '' || part === '.' || part === '..') ? null : name
}

registerHandler<{ paths: string[] }>(
  DELETE_MEDIA_JOB,
  async ({ paths }, job) => {
    const db = supabaseAdmin()
    // Asked now, not when the chat was deleted: a template, a campaign or
    // another chat may be using the same file.
    const { data, error } = await db.rpc('unused_chat_media', { p_account: job.accountId, p_paths: paths })
    if (error) throw error
    const names = (data as string[]).map((path) => objectName(path, job.accountId)).filter((name) => name !== null)
    if (names.length === 0) return
    const { error: storageError } = await db.storage.from(BUCKET).remove(names)
    if (storageError) throw storageError
  },
  {
    concurrency: 2,
    perAccount: 1,
    // About two days: longer than an outage of Storage.
    maxAttempts: 12,
    backoffMs: [MINUTE, 5 * MINUTE, 30 * MINUTE, 120 * MINUTE, 360 * MINUTE],
  },
)
