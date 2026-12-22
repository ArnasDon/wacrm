import { NextResponse } from 'next/server'
import { requireRole, toErrorResponse } from '@/lib/auth/account'
import { supabaseAdmin } from '@/lib/flows/admin-client'
import { parseMediaUrl } from '@/lib/storage/media-ref'
import { isUuid } from '@/lib/api/v1/pagination'

// Permanently delete chosen files from one chat. Owner only.
export async function DELETE(request: Request, { params }: { params: Promise<{ id: string }> }) {
  try {
    const { supabase, accountId } = await requireRole('owner')
    const { id } = await params
    const body = await request.json().catch(() => null)
    const ids: string[] = Array.isArray(body?.message_ids) ? body.message_ids.filter((v: unknown) => typeof v === 'string' && isUuid(v)) : []
    if (!isUuid(id) || ids.length === 0) return NextResponse.json({ error: 'Nothing selected' }, { status: 400 })

    const { data: conv } = await supabase.from('conversations').select('id').eq('id', id).eq('account_id', accountId).maybeSingle()
    if (!conv) return NextResponse.json({ error: 'Not found' }, { status: 404 })

    const admin = supabaseAdmin()
    let deleted = 0
    for (let i = 0; i < ids.length; i += 100) {
      const { data: rows, error } = await admin
        .from('messages').select('id, media_url').eq('conversation_id', id).in('id', ids.slice(i, i + 100))
      if (error) throw error
      for (const row of rows ?? []) {
        const ref = parseMediaUrl(row.media_url)
        // Flow media is a reusable library file, so only chat files are removed from storage.
        if (ref?.bucket === 'chat-media') {
          const { data: shared } = await admin.from('messages').select('id').eq('media_url', row.media_url).neq('id', row.id).limit(1)
          if (!shared?.length) {
            const { error: removeError } = await admin.storage.from(ref.bucket).remove([ref.path])
            if (removeError) throw removeError
          }
        }
        const { error: updateError } = await admin
          .from('messages')
          .update({ content_type: 'text', content_text: '🗑 File deleted', media_url: null, media_type: null })
          .eq('id', row.id)
        if (updateError) throw updateError
        deleted++
      }
    }
    return NextResponse.json({ deleted })
  } catch (err) {
    return toErrorResponse(err)
  }
}
