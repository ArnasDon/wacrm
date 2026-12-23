import { NextResponse } from 'next/server'
import { getCurrentAccount, requireRole, toErrorResponse } from '@/lib/auth/account'
import {
  deleteFlow,
  getFlowById,
  replaceFlowGraph,
  updateFlowHeader,
  type FlowDto,
} from '@/lib/db/repositories/flow.repo'
import { validateFlowForActivation } from '@/lib/flows/validate'
import { MAX_FLOW_TIMEOUT_HOURS } from '@/lib/flows/types'
import { getT } from '@/lib/i18n/translate'

const t = getT('Api')

interface PutBody {
  name?: string
  description?: string | null
  trigger_type?: 'keyword' | 'first_inbound_message' | 'manual'
  trigger_config?: Record<string, unknown>
  entry_node_id?: string | null
  fallback_policy?: Record<string, unknown>
  nodes?: Array<{
    id?: string
    node_key: string
    node_type: string
    config: Record<string, unknown>
    position_x?: number
    position_y?: number
  }>
}

function isValidFallbackPolicy(policy: unknown): boolean {
  if (policy === undefined) return true
  if (!policy || typeof policy !== 'object' || Array.isArray(policy)) return false
  const hours = (policy as { on_timeout_hours?: unknown }).on_timeout_hours
  if (hours === undefined) return true
  return (
    typeof hours === 'number' &&
    Number.isFinite(hours) &&
    hours > 0 &&
    hours <= MAX_FLOW_TIMEOUT_HOURS
  )
}

function toNodeRows(flow: FlowDto) {
  return (flow.nodes ?? []).map((n) => ({
    ...n,
    flow_id: flow.id,
  }))
}

export async function GET(
  _request: Request,
  context: { params: Promise<{ id: string }> },
) {
  const { id } = await context.params
  try {
    const ctx = await getCurrentAccount()
    const flow = await getFlowById(ctx.accountId, id)
    if (!flow) return NextResponse.json({ error: t('common.notFound') }, { status: 404 })
    return NextResponse.json({ flow, nodes: toNodeRows(flow) })
  } catch (err) {
    return toErrorResponse(err)
  }
}

export async function PUT(
  request: Request,
  context: { params: Promise<{ id: string }> },
) {
  const { id } = await context.params
  let accountId: string
  try {
    accountId = (await requireRole('agent')).accountId
  } catch (err) {
    return toErrorResponse(err)
  }

  const current = await getFlowById(accountId, id)
  if (!current) {
    return NextResponse.json({ error: t('common.notFound') }, { status: 404 })
  }

  const body = (await request.json().catch(() => null)) as PutBody | null
  if (!body) {
    return NextResponse.json({ error: t('common.invalidJson') }, { status: 400 })
  }
  if (body.name !== undefined && !body.name.trim()) {
    return NextResponse.json({ error: t('flows.nameEmpty') }, { status: 400 })
  }
  if (!isValidFallbackPolicy(body.fallback_policy)) {
    return NextResponse.json(
      { error: t('flows.timeoutHoursInvalid', { max: MAX_FLOW_TIMEOUT_HOURS }) },
      { status: 400 },
    )
  }

  if (current.status === 'active') {
    const nodesForValidation = body.nodes ?? toNodeRows(current)
    const issues = validateFlowForActivation(
      {
        name: body.name !== undefined ? body.name.trim() : current.name,
        trigger_type: body.trigger_type ?? current.trigger_type,
        trigger_config: body.trigger_config ?? current.trigger_config ?? {},
        entry_node_id:
          body.entry_node_id !== undefined ? body.entry_node_id : current.entry_node_id,
      },
      nodesForValidation,
    )
    if (issues.some((i) => i.severity === 'error')) {
      return NextResponse.json(
        { error: t('flows.cannotSaveActive'), issues },
        { status: 422 },
      )
    }
  }

  const headerPatch: Parameters<typeof updateFlowHeader>[2] = {}
  if (body.name !== undefined) headerPatch.name = body.name.trim()
  if (body.description !== undefined) headerPatch.description = body.description
  if (body.trigger_type !== undefined) headerPatch.triggerType = body.trigger_type
  if (body.trigger_config !== undefined) headerPatch.triggerConfig = body.trigger_config
  if (body.entry_node_id !== undefined) headerPatch.entryNodeId = body.entry_node_id
  if (body.fallback_policy !== undefined) headerPatch.fallbackPolicy = body.fallback_policy

  let updated: FlowDto | null
  if (body.nodes !== undefined) {
    const replaced = await replaceFlowGraph(
      accountId,
      id,
      body.nodes.map((n) => ({
        id: n.id,
        nodeKey: n.node_key,
        nodeType: n.node_type as Parameters<typeof replaceFlowGraph>[2][number]['nodeType'],
        config: n.config,
        positionX: n.position_x ?? 0,
        positionY: n.position_y ?? 0,
      })),
      headerPatch,
    )
    updated = replaced?.flow ?? null
  } else {
    updated = await updateFlowHeader(accountId, id, headerPatch)
  }

  if (!updated) {
    return NextResponse.json({ error: t('common.notFound') }, { status: 404 })
  }
  return NextResponse.json({ flow: updated, nodes: toNodeRows(updated) })
}

export async function DELETE(
  _request: Request,
  context: { params: Promise<{ id: string }> },
) {
  const { id } = await context.params
  let accountId: string
  try {
    accountId = (await requireRole('agent')).accountId
  } catch (err) {
    return toErrorResponse(err)
  }

  const deleted = await deleteFlow(accountId, id)
  if (!deleted) {
    return NextResponse.json({ error: t('common.notFound') }, { status: 404 })
  }
  return NextResponse.json({ ok: true })
}
