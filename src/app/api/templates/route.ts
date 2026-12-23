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
    const statusRaw = new URL(request.url).searchParams.get('status');
    const status =
      statusRaw && STATUS_SET.has(statusRaw as TemplateStatus)
        ? (statusRaw as TemplateStatus)
        : undefined;
    const templates = await listMessageTemplates(ctx.accountId, status);
    return NextResponse.json({ templates });
  } catch (err) {
    return toErrorResponse(err);
  }
}
