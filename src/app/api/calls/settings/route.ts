import { requireRole, toErrorResponse } from '@/lib/auth/account';
import {
  hasAccountPermission,
  requirePermission,
} from '@/lib/auth/permissions-server';
import {
  connectedCallingLine,
  callingSettings,
  isValidSchedule,
} from '@/lib/calls/account';
import { supabaseAdmin } from '@/lib/supabase/admin';

export async function GET() {
  try {
    const ctx = await requireRole('viewer');
    const [control, configure] = await Promise.all([
      hasAccountPermission(ctx, 'calls.control'),
      hasAccountPermission(ctx, 'transcripts.configure'),
    ]);
    if (!control && !configure)
      return Response.json(
        { error: 'Insufficient permissions' },
        { status: 403 }
      );
    const line = await connectedCallingLine(ctx.accountId);
    return Response.json(
      {
        connected: Boolean(line),
        control,
        configure,
        settings: line ? await callingSettings(ctx.accountId, line) : null,
      },
      { headers: { 'Cache-Control': 'private, no-store' } }
    );
  } catch (error) {
    return toErrorResponse(error);
  }
}

export async function PUT(request: Request) {
  try {
    const ctx = await requirePermission('transcripts.configure');
    const line = await connectedCallingLine(ctx.accountId);
    if (!line)
      return Response.json(
        { error: 'No connected WhatsApp line' },
        { status: 409 }
      );
    const body = await request.json().catch(() => null);
    if (
      !body ||
      !isValidSchedule(body.weekdays, body.work_start, body.work_end) ||
      !Number.isInteger(body.priority_seconds) ||
      body.priority_seconds < 0 ||
      body.priority_seconds > 25 ||
      !Number.isInteger(body.callback_minutes) ||
      body.callback_minutes < 5 ||
      body.callback_minutes > 480 ||
      typeof body.timezone !== 'string' ||
      typeof body.distribution_enabled !== 'boolean' ||
      typeof body.outbound_enabled !== 'boolean' ||
      typeof body.transcription_enabled !== 'boolean'
    ) {
      return Response.json(
        { error: 'Invalid calling settings' },
        { status: 400 }
      );
    }
    if (ctx.role !== 'owner' && body.transcription_enabled) {
      return Response.json({ error: 'Owner required' }, { status: 403 });
    }
    try {
      new Intl.DateTimeFormat('en', { timeZone: body.timezone });
    } catch {
      return Response.json({ error: 'Invalid time zone' }, { status: 400 });
    }
    if (
      process.env.WACRM_CALL_PILOT_ACCOUNT_ID &&
      (ctx.accountId !== process.env.WACRM_CALL_PILOT_ACCOUNT_ID ||
        line !== process.env.WACRM_CALL_PILOT_PHONE_NUMBER_ID) &&
      (body.distribution_enabled ||
        body.outbound_enabled ||
        body.transcription_enabled)
    ) {
      return Response.json(
        { error: 'The connected line is outside the approved pilot' },
        { status: 403 }
      );
    }
    const { error } = await supabaseAdmin()
      .from('call_workspace_settings')
      .upsert({
        account_id: ctx.accountId,
        phone_number_id: line,
        weekdays: body.weekdays,
        work_start: body.work_start,
        work_end: body.work_end,
        timezone: body.timezone,
        callback_minutes: body.callback_minutes,
        priority_seconds: body.priority_seconds,
        distribution_enabled: body.distribution_enabled,
        outbound_enabled: body.outbound_enabled,
        ...(ctx.role === 'owner'
          ? { transcription_enabled: body.transcription_enabled }
          : {}),
      });
    if (error) throw error;
    return Response.json({ success: true });
  } catch (error) {
    return toErrorResponse(error);
  }
}
