import { toErrorResponse } from '@/lib/auth/account';
import { requirePermission } from '@/lib/auth/permissions-server';
import { supabaseAdmin } from '@/lib/supabase/admin';
import { isUuid } from '@/lib/calls/account';

export async function GET(request: Request) {
  try {
    const ctx = await requirePermission('contacts.write');
    const id = new URL(request.url).searchParams.get('contact');
    if (!isUuid(id))
      return Response.json({ error: 'Invalid contact' }, { status: 400 });
    const { data, error } = await supabaseAdmin()
      .from('call_transcription_consents')
      .select('granted, purpose, recorded_at, valid_until')
      .eq('account_id', ctx.accountId)
      .eq('contact_id', id)
      .order('recorded_at', { ascending: false })
      .order('id', { ascending: false })
      .limit(1)
      .maybeSingle();
    if (error) throw error;
    return Response.json(
      { consent: data },
      { headers: { 'Cache-Control': 'private, no-store' } }
    );
  } catch (error) {
    return toErrorResponse(error);
  }
}

async function countRetained(
  accountId: string,
  contactId: string
): Promise<number> {
  const { count, error } = await supabaseAdmin()
    .from('call_transcript_archive')
    .select('call_session_id', { count: 'exact', head: true })
    .eq('account_id', accountId)
    .eq('contact_id', contactId)
    .not('transcript_text', 'is', null);
  if (error) throw error;
  return count ?? 0;
}

export async function POST(request: Request) {
  try {
    const ctx = await requirePermission('contacts.write');
    const body = await request.json().catch(() => null);
    if (!body || !isUuid(body.contactId) || typeof body.granted !== 'boolean') {
      return Response.json({ error: 'Invalid consent' }, { status: 400 });
    }
    const source = typeof body.source === 'string' ? body.source.trim() : '';
    const reference =
      typeof body.reference === 'string' ? body.reference.trim() : '';
    const purpose = typeof body.purpose === 'string' ? body.purpose.trim() : '';
    const validUntil = body.validUntil ? new Date(body.validUntil) : null;
    if (
      !source ||
      source.length > 100 ||
      !reference ||
      reference.length > 250 ||
      !purpose ||
      purpose.length > 250 ||
      (validUntil &&
        (!Number.isFinite(+validUntil) || +validUntil <= Date.now()))
    ) {
      return Response.json(
        { error: 'Consent evidence or purpose is invalid' },
        { status: 400 }
      );
    }
    const { data, error } = await supabaseAdmin().rpc(
      'record_call_transcription_consent',
      {
        p_account: ctx.accountId,
        p_contact: body.contactId,
        p_actor: ctx.userId,
        p_granted: body.granted,
        p_source: source,
        p_reference: reference,
        p_purpose: purpose,
        p_valid_until: validUntil?.toISOString() ?? null,
      }
    );
    if (error) throw error;
    if (!data)
      return Response.json({ error: 'Contact unavailable' }, { status: 404 });
    // Withdrawing stops new transcripts and summaries but keeps existing text.
    // The caller has to be told, so someone can decide whether to delete it.
    const retained = body.granted
      ? 0
      : await countRetained(ctx.accountId, body.contactId);
    return Response.json({ success: true, retained }, { status: 201 });
  } catch (error) {
    return toErrorResponse(error);
  }
}
