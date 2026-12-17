import { toErrorResponse } from '@/lib/auth/account';
import {
  assertAccountPermission,
  requirePermission,
} from '@/lib/auth/permissions-server';
import { supabaseAdmin } from '@/lib/supabase/admin';
import { sanitizePhoneForMeta } from '@/lib/whatsapp/phone-utils';
import { sendTarget } from '@/lib/whatsapp/recipient';
import {
  connectOutboundCall,
  resolveCallCredentials,
  sendCallPermissionRequest,
  terminateCall,
  verifyOutboundPermission,
} from '@/lib/whatsapp/calls-api';
import { verifyPhoneNumber } from '@/lib/whatsapp/meta-api';
import {
  callingSettings,
  connectedCallingLine,
  isUuid,
} from '@/lib/calls/account';

export async function POST(request: Request) {
  try {
    const ctx = await requirePermission('calls.control');
    await assertAccountPermission(ctx, 'conversations.read');
    const body = await request.json().catch(() => null);
    if (!isUuid(body?.conversationId))
      return Response.json({ error: 'Invalid conversation' }, { status: 400 });
    const requestingPermission = body.action === 'request_permission';
    if (
      !requestingPermission &&
      (!isUuid(body.id) ||
        typeof body.sdp !== 'string' ||
        !body.sdp.startsWith('v=0') ||
        body.sdp.length > 65_536)
    )
      return Response.json({ error: 'Invalid SDP offer' }, { status: 400 });

    const db = supabaseAdmin();
    const line = await connectedCallingLine(ctx.accountId);
    if (
      !line ||
      !(await callingSettings(ctx.accountId, line))?.outbound_enabled
    ) {
      return Response.json(
        { error: 'Outbound calls are disabled' },
        { status: 403 }
      );
    }
    const { data: conversation, error } = await db
      .from('conversations')
      .select('contact_id')
      .eq('id', body.conversationId)
      .eq('account_id', ctx.accountId)
      .maybeSingle();
    if (error) throw error;
    if (!conversation?.contact_id)
      return Response.json(
        { error: 'Conversation unavailable' },
        { status: 404 }
      );
    const { data: contact, error: contactError } = await db
      .from('contacts')
      .select('phone, wa_user_id, wa_phone')
      .eq('id', conversation.contact_id)
      .eq('account_id', ctx.accountId)
      .maybeSingle();
    if (contactError) throw contactError;
    const recipient = sendTarget(contact);
    if (!recipient)
      return Response.json(
        { error: 'Contact cannot be called' },
        { status: 409 }
      );

    const meta = { accountId: ctx.accountId, phoneNumberId: line, recipient };
    if (requestingPermission) {
      await assertAccountPermission(ctx, 'conversations.write');
      const from = new Date(
        Date.now() - 23 * 3600_000 - 55 * 60_000
      ).toISOString();
      const [messages, calls] = await Promise.all([
        db
          .from('messages')
          .select('id')
          .eq('conversation_id', body.conversationId)
          .eq('sender_type', 'customer')
          .neq('content_type', 'call')
          .gte('created_at', from)
          .limit(1),
        db
          .from('call_sessions')
          .select('id')
          .eq('account_id', ctx.accountId)
          .eq('phone_number_id', line)
          .eq('conversation_id', body.conversationId)
          .gte('created_at', from)
          .or('direction.eq.USER_INITIATED,outcome.eq.accepted')
          .limit(1),
      ]);
      if (messages.error || calls.error) throw messages.error || calls.error;
      if (!messages.data.length && !calls.data.length) {
        return Response.json(
          { error: 'WhatsApp service window is closed' },
          { status: 409 }
        );
      }
      const text =
        '¿Nos autorizas a llamarte por WhatsApp para atender tu solicitud?';
      let id: string;
      try {
        id = await sendCallPermissionRequest({ ...meta, text });
      } catch {
        return Response.json(
          { error: 'Meta could not send the permission request' },
          { status: 502 }
        );
      }
      const { error: writeError } = await db.from('messages').insert({
        conversation_id: body.conversationId,
        sender_type: 'agent',
        sender_id: ctx.userId,
        content_type: 'interactive',
        content_text: text,
        status: 'sent',
        message_id: id,
      });
      if (writeError)
        console.error(
          '[calls] Permission request history could not be recorded'
        );
      return Response.json({ success: true, historySaved: !writeError });
    }

    const { data: saved } = await db
      .from('call_sessions')
      .select('id, status')
      .eq('id', body.id)
      .eq('account_id', ctx.accountId)
      .eq('answered_by', ctx.userId)
      .eq('conversation_id', body.conversationId)
      .eq('direction', 'BUSINESS_INITIATED')
      .maybeSingle();
    if (saved) return Response.json(saved, { status: 202 });

    try {
      const credentials = await resolveCallCredentials(meta);
      const [info, evidence] = await Promise.all([
        verifyPhoneNumber(credentials),
        db
          .from('whatsapp_call_grants')
          .select('granted')
          .eq('account_id', ctx.accountId)
          .eq('phone_number_id', line)
          .eq('recipient', recipient)
          .maybeSingle(),
      ]);
      if (evidence.error) throw evidence.error;
      const number = sanitizePhoneForMeta(info.display_phone_number);
      if (
        !(await verifyOutboundPermission({
          ...meta,
          ...credentials,
          explicitGrantRequired: !number || /^(52|57)/.test(number),
          explicitGrantRecorded: evidence.data?.granted,
        }))
      ) {
        return Response.json(
          {
            code: 'call_permission_required',
            error: 'WhatsApp call permission is required',
          },
          { status: 403 }
        );
      }
    } catch {
      return Response.json(
        { error: 'Meta call permission could not be verified' },
        { status: 502 }
      );
    }

    const { error: insertError } = await db.from('call_sessions').insert({
      id: body.id,
      account_id: ctx.accountId,
      phone_number_id: line,
      conversation_id: body.conversationId,
      contact_id: conversation.contact_id,
      direction: 'BUSINESS_INITIATED',
      status: 'claimed',
      answered_by: ctx.userId,
      wa_call_id: `pending:${body.id}`,
      offer_sdp: '',
      transcription_skipped: true,
      expires_at: new Date(Date.now() + 120_000).toISOString(),
    });
    if (insertError?.code === '23505')
      return Response.json(
        { error: 'This call attempt already exists' },
        { status: 409 }
      );
    if (insertError) throw insertError;
    let callId: string;
    try {
      callId = await connectOutboundCall({
        ...meta,
        sessionId: body.id,
        sdp: body.sdp,
      });
    } catch {
      await db
        .from('call_sessions')
        .update({
          status: 'failed',
          end_reason: 'failed',
          ended_at: new Date().toISOString(),
        })
        .eq('id', body.id)
        .eq('account_id', ctx.accountId)
        .eq('wa_call_id', `pending:${body.id}`);
      return Response.json(
        { error: 'Meta could not start the call' },
        { status: 502 }
      );
    }
    const { error: updateError } = await db
      .from('call_sessions')
      .update({ wa_call_id: callId })
      .eq('id', body.id)
      .eq('account_id', ctx.accountId)
      .eq('wa_call_id', `pending:${body.id}`);
    if (updateError) throw updateError;
    const { data: current } = await db
      .from('call_sessions')
      .select('hangup_started_at')
      .eq('id', body.id)
      .eq('account_id', ctx.accountId)
      .maybeSingle();
    if (current?.hangup_started_at) {
      await terminateCall({ ...meta, waCallId: callId }).catch(() => {});
      return Response.json(
        { error: 'The call was cancelled' },
        { status: 409 }
      );
    }
    return Response.json({ id: body.id }, { status: 202 });
  } catch (error) {
    return toErrorResponse(error);
  }
}
