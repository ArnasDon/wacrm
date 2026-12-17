// ============================================================
// GET /api/export/full — owner-only JSONL export of the CRM
//
// One JSON object per contact per line: contact details, tags, custom
// fields, attribution, deals, notes, tasks, memory, calls with their
// transcripts, campaigns and opt-outs, flows, and the whole chat with its
// summary. A last `without_contact` line holds what the company keeps about
// contacts it already deleted. What goes in: src/lib/export/full.ts.
//
// `?contact=<id>` exports that person only.
//
// Read from the database as the client downloads it.
// Gated by requireRole('owner') — returns 403 for admin and other roles. The
// owner always has `transcripts.export`: that permission cannot be taken away.
// ============================================================

import { NextResponse } from 'next/server';

import { requireFreshAuth, requireRole, toErrorResponse } from '@/lib/auth/account';
import { recordAudit } from '@/lib/audit/record';
import { fullExport } from '@/lib/export/full';
import { streamText } from '@/lib/export/stream';
import { isUuid } from '@/lib/http/uuid';
import { log } from '@/lib/observability/log';
import { supabaseAdmin } from '@/lib/supabase/admin';

export async function GET(request: Request) {
  try {
    const ctx = await requireRole('owner');
    // `reauth`: esto entrega TODO el contenido de la cuenta en un solo
    // archivo. Es la acción con más alcance del producto (P0-SEC-09).
    await requireFreshAuth(ctx);

    const contact = new URL(request.url).searchParams.get('contact');
    if (contact !== null) {
      const { data, error } = isUuid(contact)
        ? await supabaseAdmin().from('contacts').select('id').eq('account_id', ctx.accountId).eq('id', contact).maybeSingle()
        : { data: null, error: null };
      if (error) throw error;
      if (!data) return NextResponse.json({ error: 'Contact not found' }, { status: 404 });
    }
    await recordAudit(ctx, 'data.exported', contact ? { contact_id: contact } : {});

    const stream = streamText(fullExport(supabaseAdmin(), ctx.accountId, contact ?? undefined), (error) =>
      log.error('export.interrupted', { accountId: ctx.accountId, error }),
    );
    return new NextResponse(stream, {
      status: 200,
      headers: {
        'Content-Type': 'application/x-ndjson; charset=utf-8',
        'Content-Disposition': 'attachment; filename="full-crm-export.jsonl"',
        'Cache-Control': 'private, no-store',
      },
    });
  } catch (err) {
    return toErrorResponse(err);
  }
}
