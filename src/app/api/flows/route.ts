import { NextResponse } from 'next/server'
import { getCurrentAccount, requireRole, toErrorResponse } from '@/lib/auth/account'
import { createFlow, listFlows } from '@/lib/db/repositories/flow.repo'
import { getFlowTemplate } from '@/lib/flows/templates'
import { getT } from '@/lib/i18n/translate'

const t = getT('Api')

export async function GET() {
  try {
    const ctx = await getCurrentAccount()
    const flows = await listFlows(ctx.accountId)
    return NextResponse.json({ flows })
  } catch (err) {
    return toErrorResponse(err)
  }
}

export async function POST(request: Request) {
  let ctx: { accountId: string; userId: string }
  try {
    ctx = await requireRole('agent')
  } catch (err) {
    return toErrorResponse(err)
  }

  const body = (await request.json().catch(() => null)) as {
    name?: string
    description?: string | null
    trigger_type?: 'keyword' | 'first_inbound_message' | 'manual'
    trigger_config?: Record<string, unknown>
    template_slug?: string
  } | null
  if (!body) {
    return NextResponse.json({ error: t('common.invalidJson') }, { status: 400 })
  }

  if (body.template_slug) {
    const template = getFlowTemplate(body.template_slug)
    if (!template) {
      return NextResponse.json(
        { error: t('flows.unknownTemplate', { slug: String(body.template_slug) }) },
        { status: 400 },
      )
    }
    const flow = await createFlow(ctx.accountId, ctx.userId, {
      name: body.name?.trim() || template.name,
      description: template.description,
      triggerType: template.trigger_type,
      triggerConfig: template.trigger_config as unknown as Record<string, unknown>,
      entryNodeId: template.entry_node_id,
      nodes: template.nodes.map((n) => ({
        nodeKey: n.node_key,
        nodeType: n.node_type,
        config: n.config as unknown as Record<string, unknown>,
      })),
    })
    return NextResponse.json({ flow }, { status: 201 })
  }

  if (!body.name?.trim()) {
    return NextResponse.json({ error: t('flows.nameRequired') }, { status: 400 })
  }
  const flow = await createFlow(ctx.accountId, ctx.userId, {
    name: body.name.trim(),
    description: body.description ?? null,
    triggerType: body.trigger_type ?? 'keyword',
    triggerConfig: body.trigger_config ?? {},
  })
  return NextResponse.json({ flow }, { status: 201 })
}
