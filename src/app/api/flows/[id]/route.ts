import { NextResponse } from 'next/server'
import { isUuid } from '@/lib/http/uuid'
import { createClient } from '@/lib/supabase/server'
import { requireRole, toErrorResponse } from '@/lib/auth/account'
import { supabaseAdmin } from '@/lib/supabase/admin'
import { validateFlowForActivation } from '@/lib/flows/validate'

/**
 * GET   /api/flows/[id]  — fetch one flow with its nodes.
 * PUT   /api/flows/[id]  — replace name/trigger/entry/fallback + the
 *                          full node graph, in one transaction. Saving an
 *                          active flow publishes it, so it must pass the
 *                          same validation as activating it (422).
 * DELETE /api/flows/[id] — hard delete (RLS+CASCADE clean up nodes,
 *                          runs, events).
 *
 * All three require a signed-in caller who owns the flow. Flows is in
 * soft-GA — the beta gate that previously 404'd non-beta accounts is
 * gone; the "Beta" label in the UI is the only remaining signal.
 */

async function requireOwnership(
  flowId: string,
): Promise<
  | {
      ok: true
      userId: string
      supabase: Awaited<ReturnType<typeof createClient>>
    }
  | { ok: false; status: number; body: { error: string } }
> {
  const supabase = await createClient()
  const {
    data: { user },
  } = await supabase.auth.getUser()
  if (!user) {
    return { ok: false, status: 401, body: { error: 'Unauthorized' } }
  }
  if (!isUuid(flowId)) {
    return { ok: false, status: 404, body: { error: 'Not found' } }
  }
  // RLS scopes this to the caller — a flow owned by another user
  // returns null (404 below).
  const { data: flow, error } = await supabase
    .from('flows')
    .select('id')
    .eq('id', flowId)
    .maybeSingle()
  if (error) {
    return { ok: false, status: 500, body: { error: 'Could not load the flow' } }
  }
  if (!flow) {
    return { ok: false, status: 404, body: { error: 'Not found' } }
  }
  return { ok: true, userId: user.id, supabase }
}

export async function GET(
  _request: Request,
  context: { params: Promise<{ id: string }> },
) {
  const { id } = await context.params
  const guard = await requireOwnership(id)
  if (!guard.ok) return NextResponse.json(guard.body, { status: guard.status })
  const { supabase } = guard

  const [{ data: flow, error: flowErr }, { data: nodes, error: nodesErr }] = await Promise.all([
    supabase.from('flows').select('*').eq('id', id).maybeSingle(),
    supabase
      .from('flow_nodes')
      .select('*')
      .eq('flow_id', id)
      .order('created_at', { ascending: true }),
  ])
  // Without its nodes the editor would show an empty flow, ready to be saved.
  if (flowErr || nodesErr) {
    return NextResponse.json({ error: 'Could not load the flow' }, { status: 500 })
  }
  if (!flow) {
    return NextResponse.json({ error: 'Not found' }, { status: 404 })
  }
  return NextResponse.json({ flow, nodes: nodes ?? [] })
}

interface PutBody {
  name?: string
  description?: string | null
  trigger_type?: 'keyword' | 'first_inbound_message' | 'manual'
  trigger_config?: Record<string, unknown>
  entry_node_id?: string | null
  fallback_policy?: Record<string, unknown>
  nodes?: Array<{
    node_key: string
    node_type: string
    config: Record<string, unknown>
    position_x?: number
    position_y?: number
  }>
}

export async function PUT(
  request: Request,
  context: { params: Promise<{ id: string }> },
) {
  const { id } = await context.params

  // Writes are admin+ (see POST /api/flows) — this route mutates via
  // the service-role client which bypasses RLS entirely, so the role
  // must be enforced here.
  let accountId: string
  try {
    ;({ accountId } = await requireRole('admin'))
  } catch (err) {
    return toErrorResponse(err)
  }

  const guard = await requireOwnership(id)
  if (!guard.ok) return NextResponse.json(guard.body, { status: guard.status })

  const body = (await request.json().catch(() => null)) as PutBody | null
  if (!body) {
    return NextResponse.json({ error: 'Invalid JSON' }, { status: 400 })
  }
  if (body.name !== undefined && !body.name.trim()) {
    return NextResponse.json(
      { error: 'name cannot be empty' },
      { status: 400 },
    )
  }

  const admin = supabaseAdmin()

  const { data: current, error: currentErr } = await admin
    .from('flows')
    .select('status, name, trigger_type, trigger_config, entry_node_id')
    .eq('id', id)
    .eq('account_id', accountId)
    .maybeSingle()
  if (currentErr) {
    return NextResponse.json({ error: currentErr.message }, { status: 500 })
  }
  if (!current) return NextResponse.json({ error: 'Not found' }, { status: 404 })

  const patch: Record<string, unknown> = {}
  if (body.name !== undefined) patch.name = body.name.trim()
  if (body.description !== undefined) patch.description = body.description
  if (body.trigger_type !== undefined) patch.trigger_type = body.trigger_type
  if (body.trigger_config !== undefined) patch.trigger_config = body.trigger_config
  if (body.entry_node_id !== undefined) patch.entry_node_id = body.entry_node_id
  if (body.fallback_policy !== undefined) patch.fallback_policy = body.fallback_policy

  if (current.status === 'active') {
    let nodes = body.nodes
    if (nodes === undefined) {
      const { data, error } = await admin
        .from('flow_nodes')
        .select('node_key, node_type, config')
        .eq('flow_id', id)
      if (error) return NextResponse.json({ error: error.message }, { status: 500 })
      nodes = data as NonNullable<PutBody['nodes']>
    }
    const issues = validateFlowForActivation(
      { ...current, ...patch } as Parameters<typeof validateFlowForActivation>[0],
      nodes,
    )
    if (issues.some((issue) => issue.severity === 'error')) {
      return NextResponse.json(
        { error: 'Cannot save an active flow with errors; the previous version is still running.', issues },
        { status: 422 },
      )
    }
  }

  // `nodes` may be missing: a header-only save leaves the graph alone.
  const { data: saved, error: saveErr } = await admin.rpc('save_flow', {
    p_flow: id,
    p_account: accountId,
    p_expected_status: current.status,
    p_patch: patch,
    p_nodes: body.nodes ?? null,
  })
  if (saveErr) return NextResponse.json({ error: saveErr.message }, { status: 500 })
  if (saved === 'not_found') return NextResponse.json({ error: 'Not found' }, { status: 404 })
  if (saved === 'changed') {
    return NextResponse.json(
      { error: 'The flow changed status while it was being saved. Try again.' },
      { status: 409 },
    )
  }

  // Re-fetch and return the new state — the editor uses the response
  // to reconcile its local form state.
  const [{ data: flow }, { data: nodes }] = await Promise.all([
    admin.from('flows').select('*').eq('id', id).maybeSingle(),
    admin
      .from('flow_nodes')
      .select('*')
      .eq('flow_id', id)
      .order('created_at', { ascending: true }),
  ])
  return NextResponse.json({ flow, nodes: nodes ?? [] })
}

export async function DELETE(
  _request: Request,
  context: { params: Promise<{ id: string }> },
) {
  const { id } = await context.params

  // Writes are admin+ — see the PUT handler note. The service-role
  // client below bypasses the flows_delete RLS entirely.
  try {
    await requireRole('admin')
  } catch (err) {
    return toErrorResponse(err)
  }

  const guard = await requireOwnership(id)
  if (!guard.ok) return NextResponse.json(guard.body, { status: guard.status })

  // CASCADE on flow_nodes / flow_runs / flow_run_events handles the
  // children. Active runs end abruptly — there's no graceful "drain"
  // mechanism in v1, but that's intentional: deleting a flow is a
  // deliberate destructive action and the partial unique index will
  // free up the contact for new triggers immediately.
  const { error } = await supabaseAdmin().from('flows').delete().eq('id', id)
  if (error) {
    return NextResponse.json({ error: error.message }, { status: 500 })
  }
  return NextResponse.json({ ok: true })
}

