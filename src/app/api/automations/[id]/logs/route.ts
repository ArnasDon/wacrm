import { NextResponse } from 'next/server'
import { getCurrentAccount, toErrorResponse } from '@/lib/auth/account'
import {
  getAutomationById,
  listAutomationLogs,
} from '@/lib/db/repositories/automation.repo'
import { getContactById } from '@/lib/db/repositories/contact.repo'

export async function GET(
  request: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  try {
    const ctx = await getCurrentAccount()
    const { id } = await params
    const rawLimit = Number(new URL(request.url).searchParams.get('limit') ?? 100)
    const automation = await getAutomationById(ctx.accountId, id)
    if (!automation) {
      return NextResponse.json({ error: 'Not found' }, { status: 404 })
    }
    const rawLogs = await listAutomationLogs(
      ctx.accountId,
      id,
      Number.isFinite(rawLimit) ? rawLimit : 100,
    )

    const contactIds = [...new Set(rawLogs.flatMap((l) => (l.contactId ? [l.contactId] : [])))]
    const contactEntries = await Promise.all(
      contactIds.map(async (cid) => {
        const c = await getContactById(ctx.accountId, cid)
        return [cid, c ? { id: c.id, name: c.name, phone: c.phone } : null] as const
      }),
    )
    const contactMap = new Map(contactEntries)

    const logs = rawLogs.map((l) => ({
      id: l._id,
      account_id: l.accountId,
      automation_id: l.automationId,
      contact_id: l.contactId,
      trigger_event: l.triggerEvent,
      steps_executed: l.stepsExecuted,
      status: l.status,
      error_message: l.errorMessage ?? null,
      created_at: l.createdAt.toISOString(),
      contact: l.contactId ? (contactMap.get(l.contactId) ?? null) : null,
    }))

    return NextResponse.json({ automation, logs })
  } catch (err) {
    return toErrorResponse(err)
  }
}
