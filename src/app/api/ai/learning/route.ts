import { NextResponse } from 'next/server'
import { toErrorResponse } from '@/lib/auth/account'
import { assertAccountPermission, requirePermission } from '@/lib/auth/permissions-server'
import { hasMinRole } from '@/lib/auth/roles'
import { loadEmbeddingsKey } from '@/lib/ai/config'
import { ingestDocument } from '@/lib/ai/knowledge'
import { isScrubbedLearning } from '@/lib/ai/commercial-memory'
import { checkRateLimit, rateLimitResponse, RATE_LIMITS } from '@/lib/rate-limit'
import { supabaseAdmin } from '@/lib/supabase/admin'

const uuid = /^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i

export async function GET() {
  try {
    const { supabase, accountId, role } = await requirePermission('learning.approve')
    if (!hasMinRole(role, 'admin')) return NextResponse.json({ error: 'Permiso insuficiente' }, { status: 403 })
    const { data, error } = await supabase.from('ai_learning_proposals')
      .select('id, conversation_id, title, content, source, created_at')
      .eq('account_id', accountId).eq('state', 'pending').order('created_at').limit(100)
    if (error) throw error
    return NextResponse.json({ proposals: data }, { headers: { 'Cache-Control': 'private, no-store' } })
  } catch (err) { return toErrorResponse(err) }
}

export async function POST(request: Request) {
  try {
    const ctx = await requirePermission('learning.propose')
    await assertAccountPermission(ctx, 'conversations.read')
    const { accountId, supabase, userId } = ctx
    const rate = checkRateLimit(`learning-propose:${userId}`, RATE_LIMITS.adminAction)
    if (!rate.success) return rateLimitResponse(rate)
    const body = await request.json().catch(() => null)
    const conversationId = typeof body?.conversationId === 'string' ? body.conversationId : ''
    const title = typeof body?.title === 'string' ? body.title.trim() : ''
    const content = typeof body?.content === 'string' ? body.content.trim() : ''
    if (!uuid.test(conversationId) || !title || title.length > 160 || !content || content.length > 4000) {
      return NextResponse.json({ error: 'Revisa el título y el contenido de la propuesta.' }, { status: 400 })
    }
    const { data: conversation, error } = await supabase.from('conversations')
      .select('id, contact_id').eq('id', conversationId).eq('account_id', accountId).maybeSingle()
    if (error) throw error
    if (!conversation) return NextResponse.json({ error: 'Conversación no disponible' }, { status: 404 })
    const db = supabaseAdmin()
    const { data: contact, error: contactError } = await db.from('contacts')
      .select('name').eq('id', conversation.contact_id).eq('account_id', accountId).maybeSingle()
    if (contactError) throw contactError
    if (!isScrubbedLearning(`${title}\n${content}`, contact?.name)) {
      return NextResponse.json({ error: 'Elimina los datos personales o sensibles de la propuesta.', code: 'personal_data' }, { status: 400 })
    }
    const { error: writeError } = await db.from('ai_learning_proposals').insert({
      account_id: accountId, conversation_id: conversationId, title, content, source: 'agent', proposed_by: userId,
    })
    if (writeError) throw writeError
    return NextResponse.json({ success: true }, { status: 201 })
  } catch (err) { return toErrorResponse(err) }
}

/**
 * With semantic search on, text without an embedding loses its place to text
 * that has one, so an approved lesson could stay unused. The approval itself is
 * already saved: a failure here only means it needs a reindex.
 */
async function embedApproved(db: ReturnType<typeof supabaseAdmin>, accountId: string, proposalId: string, content: string) {
  try {
    const { key: embeddingsApiKey, corrupt } = await loadEmbeddingsKey(db, accountId)
    if (!embeddingsApiKey) return !corrupt
    const { data, error } = await db.from('ai_learning_proposals').select('document_id')
      .eq('account_id', accountId).eq('id', proposalId).single()
    if (error) throw error
    await ingestDocument(db, accountId, { embeddingsApiKey }, data.document_id, content)
    return true
  } catch {
    console.error('[ai/learning] Approved knowledge could not be embedded')
    return false
  }
}

export async function PATCH(request: Request) {
  try {
    const { supabase, accountId, userId, role } = await requirePermission('learning.approve')
    if (!hasMinRole(role, 'admin')) return NextResponse.json({ error: 'Permiso insuficiente' }, { status: 403 })
    const rate = checkRateLimit(`learning-review:${userId}`, RATE_LIMITS.adminAction)
    if (!rate.success) return rateLimitResponse(rate)
    const body = await request.json().catch(() => null)
    const id = typeof body?.id === 'string' ? body.id : ''
    const approve = body?.action === 'approve'
    if (!uuid.test(id) || (!approve && body?.action !== 'reject')) {
      return NextResponse.json({ error: 'Revisión no válida' }, { status: 400 })
    }
    const { data: proposal, error } = await supabase.from('ai_learning_proposals')
      .select('conversation_id').eq('id', id).eq('account_id', accountId).eq('state', 'pending').maybeSingle()
    if (error) throw error
    if (!proposal) return NextResponse.json({ error: 'Propuesta pendiente no encontrada' }, { status: 404 })
    const db = supabaseAdmin()
    const title = typeof body.title === 'string' ? body.title.trim() : ''
    const content = typeof body.content === 'string' ? body.content.trim() : ''
    if (approve) {
      if (body.scrubbed !== true || !title || title.length > 160 || !content || content.length > 4000) {
        return NextResponse.json({ error: 'Completa el texto y confirma la revisión de privacidad.' }, { status: 400 })
      }
      const { data: conversation, error: lookupError } = await db.from('conversations')
        .select('contact_id').eq('account_id', accountId).eq('id', proposal.conversation_id).maybeSingle()
      if (lookupError) throw lookupError
      if (!conversation) return NextResponse.json({ error: 'Conversación no disponible' }, { status: 404 })
      const { data: contact, error: contactError } = await db.from('contacts')
        .select('name').eq('account_id', accountId).eq('id', conversation.contact_id).maybeSingle()
      if (contactError) throw contactError
      if (!isScrubbedLearning(`${title}\n${content}`, contact?.name)) {
        return NextResponse.json({ error: 'Elimina los datos personales o sensibles del texto.', code: 'personal_data' }, { status: 400 })
      }
    }
    const { data: completed, error: reviewError } = await db.rpc('review_ai_learning', {
      p_account: accountId, p_proposal: id, p_user: userId, p_approve: approve,
      p_title: title, p_content: content,
    })
    if (reviewError) throw reviewError
    if (!completed) return NextResponse.json({ error: 'La propuesta ya fue revisada.' }, { status: 409 })
    return NextResponse.json({ success: true, indexed: !approve || await embedApproved(db, accountId, id, content) })
  } catch (err) { return toErrorResponse(err) }
}
