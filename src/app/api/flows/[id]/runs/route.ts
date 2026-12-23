import { NextResponse } from 'next/server'
import { getCurrentAccount, toErrorResponse } from '@/lib/auth/account'
import { getFlowById, listFlowRunsWithEvents } from '@/lib/db/repositories/flow.repo'
import { getT } from '@/lib/i18n/translate'

const t = getT('Api')

export async function GET(
  _request: Request,
  context: { params: Promise<{ id: string }> },
) {
  const { id } = await context.params
  try {
    const ctx = await getCurrentAccount()
    const flow = await getFlowById(ctx.accountId, id)
    if (!flow) {
      return NextResponse.json({ error: t('common.notFound') }, { status: 404 })
    }
    const { runs, events } = await listFlowRunsWithEvents(ctx.accountId, id, 50)
    return NextResponse.json({
      flow: { id: flow.id, name: flow.name },
      runs,
      events,
    })
  } catch (err) {
    return toErrorResponse(err)
  }
}
