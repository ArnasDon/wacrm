// Display-only tags that MIRROR consent ('opted-in' / 'opted-out').
// The send guard reads contacts.opt_in_status and never these tags.

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Db = any

const TAGS = {
  opted_in: { name: 'opted-in', color: '#16a34a', opposite: 'opted-out' },
  opted_out: { name: 'opted-out', color: '#dc2626', opposite: 'opted-in' },
} as const

async function ensureTag(db: Db, userId: string, name: string, color: string): Promise<string | null> {
  const { data } = await db.from('tags').select('id').eq('user_id', userId).eq('name', name).maybeSingle()
  if (data?.id) return data.id as string
  const { data: created } = await db.from('tags').insert({ user_id: userId, name, color }).select('id').single()
  return (created?.id as string) ?? null
}

/** Attach the matching consent tag and remove the opposite one. */
export async function syncConsentTag(
  db: Db,
  userId: string,
  contactIds: string[],
  status: 'opted_in' | 'opted_out',
): Promise<void> {
  if (contactIds.length === 0) return
  const t = TAGS[status]
  const tagId = await ensureTag(db, userId, t.name, t.color)
  if (!tagId) return
  const { data: opp } = await db.from('tags').select('id').eq('user_id', userId).eq('name', t.opposite).maybeSingle()
  const CHUNK = 200
  for (let i = 0; i < contactIds.length; i += CHUNK) {
    const ids = contactIds.slice(i, i + CHUNK)
    if (opp?.id) await db.from('contact_tags').delete().eq('tag_id', opp.id).in('contact_id', ids)
    await db.from('contact_tags').upsert(
      ids.map((contact_id) => ({ contact_id, tag_id: tagId })),
      { onConflict: 'contact_id,tag_id', ignoreDuplicates: true },
    )
  }
}
