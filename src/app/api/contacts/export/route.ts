// ============================================================
// GET /api/contacts/export — permission-gated CSV export of contacts
//
// Exports contacts for the account in CSV format.
// Columns are symmetric with contact import (phone, name, email,
// company, tags) plus read-only extras: source, origin_campaign, created_at.
// The role permission also governs direct requests.
//
// Read from the database as the client downloads it.
// ============================================================

import { NextResponse } from 'next/server';
import { assertAccountPermission, requirePermission } from '@/lib/auth/permissions-server';

import type { SupabaseClient } from '@supabase/supabase-js';

import { toErrorResponse } from '@/lib/auth/account';
import { recordAudit } from '@/lib/audit/record';
import { supabaseAdmin } from '@/lib/supabase/admin';
import { toCsv } from '@/lib/export/csv';
import { campaignNames, contactBatches } from '@/lib/export/full';
import { streamText } from '@/lib/export/stream';
import { log } from '@/lib/observability/log';

const HEADER = ['phone', 'name', 'email', 'company', 'tags', 'source', 'origin_campaign', 'created_at'];

interface ExportedContact {
  phone: string | null;
  name: string | null;
  email: string | null;
  company: string | null;
  source: string | null;
  source_campaign_id: string | null;
  created_at: string | null;
  contact_tags: Array<{ tags: { name: string } | null }>;
}

async function* contactsCsv(db: SupabaseClient, accountId: string): AsyncGenerator<string> {
  yield toCsv([HEADER]);
  const campaigns = await campaignNames(db, accountId);
  const columns = 'id, phone, name, email, company, source, source_campaign_id, created_at, contact_tags(tags(name))';
  const batches = contactBatches<ExportedContact>(db, accountId, columns, 1000);
  for await (const contacts of batches) {
    const rows = contacts.map((c) => [
      c.phone || '',
      c.name || '',
      c.email || '',
      c.company || '',
      c.contact_tags.map((ct) => ct.tags?.name).filter(Boolean).join(', '),
      c.source || '',
      c.source_campaign_id ? campaigns.get(c.source_campaign_id) || c.source_campaign_id : '',
      c.created_at || '',
    ]);
    yield `\n${toCsv(rows)}`;
  }
}

export async function GET() {
  try {
    const ctx = await requirePermission('contacts.export');
    await assertAccountPermission(ctx, 'contacts.read');

    // Counted first: the trace has to exist before anything leaves.
    const { count, error } = await supabaseAdmin()
      .from('contacts')
      .select('id', { count: 'exact', head: true })
      .eq('account_id', ctx.accountId);
    if (error) throw error;
    await recordAudit(ctx, 'contacts.exported', { rows: count ?? 0 });

    const stream = streamText(contactsCsv(supabaseAdmin(), ctx.accountId), (cause) =>
      log.error('export.interrupted', { accountId: ctx.accountId, error: cause }),
    );
    return new NextResponse(stream, {
      status: 200,
      headers: {
        'Content-Type': 'text/csv; charset=utf-8',
        'Content-Disposition': 'attachment; filename="contacts-export.csv"',
        'Cache-Control': 'private, no-store',
      },
    });
  } catch (err) {
    return toErrorResponse(err);
  }
}
