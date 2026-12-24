import { NextResponse } from 'next/server';
import { getCurrentAccount, toErrorResponse } from '@/lib/auth/account';
import { listMessageTemplates, type TemplateStatus } from '@/lib/db/repositories/whatsapp.repo';

const STATUS_SET = new Set<TemplateStatus>([
  'DRAFT',
  'PENDING',
  'APPROVED',
  'REJECTED',
  'PAUSED',
  'DISABLED',
  'IN_APPEAL',
  'PENDING_DELETION',
]);

export async function GET(request: Request) {
  try {
    const ctx = await getCurrentAccount();
    const sp = new URL(request.url).searchParams;
    const statusRaw = sp.get('status');
    const namesRaw = sp.get('names');
    const status =
      statusRaw && STATUS_SET.has(statusRaw as TemplateStatus)
        ? (statusRaw as TemplateStatus)
        : undefined;
    let templates = await listMessageTemplates(ctx.accountId, status);
    if (namesRaw) {
      const wanted = new Set(
        namesRaw
          .split('\n')
          .map((n) => n.trim())
          .filter(Boolean),
      );
      if (wanted.size > 0) {
        templates = templates.filter((tpl) => wanted.has(tpl.name));
      }
    }
    return NextResponse.json({ templates });
  } catch (err) {
    return toErrorResponse(err);
  }
}
