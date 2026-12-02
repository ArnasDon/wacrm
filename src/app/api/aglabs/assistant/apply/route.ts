// AG LABS: applies one card the assistant proposed (#38, flows #57, stage
// moves #47), exactly once. Notes and stage moves are recorded with what
// /api/aglabs/assistant/undo needs to revert them.
// Validation runs here; the database function aglabs_apply_assistant_action
// (migration 9006) then creates the item and records the card in one
// transaction, so a failure saves nothing and a repeat returns the first
// result. Message templates are never applied here: they open the editor.
import { randomUUID } from 'node:crypto'
import { NextResponse } from 'next/server'
import {
  ForbiddenError,
  UnauthorizedError,
  requireRole,
  toErrorResponse,
} from '@/lib/auth/account'
import { supabaseAdmin } from '@/lib/ai/admin-client'
import { flattenSteps } from '@/lib/automations/steps-tree'
import type { BuilderStepInput } from '@/lib/automations/steps-tree'
import { buildFlowDraft } from '@/aglabs/assistant/flow-draft'
import {
  automationRequest,
  parseAction,
  quickReplyRequest,
} from '@/aglabs/assistant/protocol'

const APPLIED_KINDS = new Set(['quick_reply', 'automation', 'note', 'flow', 'stage'])
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
const headers = { 'Cache-Control': 'no-store' }

function invalid() {
  return NextResponse.json({ error: 'invalid_action' }, { status: 400, headers })
}

export async function POST(request: Request) {
  try {
    const { accountId, userId } = await requireRole('agent')
    const body = (await request.json().catch(() => null)) as { id?: unknown; action?: unknown } | null
    const id = typeof body?.id === 'string' && UUID.test(body.id) ? body.id : null
    const action = parseAction(body?.action)
    if (!id || !action || !APPLIED_KINDS.has(action.kind)) {
      return invalid()
    }

    let item: Record<string, unknown>
    let steps: unknown[] = []
    if (action.kind === 'stage') {
      // The function checks the deal is open, in the account, and the stage in its pipeline.
      item = { deal_id: action.dealId, stage_id: action.stageId }
    } else if (action.kind === 'note') {
      // The function checks the contact belongs to the account.
      item = { contact_id: action.contactId, note_text: action.text }
    } else if (action.kind === 'flow') {
      // Rebuilt and validated here; the model never supplies the graph.
      const draft = buildFlowDraft(action)
      if (!draft) return invalid()
      item = { name: draft.flow.name, entry_node_id: draft.flow.entry_node_id }
      steps = draft.nodes
    } else if (action.kind === 'quick_reply') {
      const req = quickReplyRequest(action)
      if (!req.title.trim() || !req.content_text.trim()) return invalid()
      item = { title: req.title.trim(), content_text: req.content_text }
    } else if (action.kind === 'automation') {
      const req = automationRequest(action)
      if (!req.name.trim() || !req.trigger_type) return invalid()
      item = {
        name: req.name.trim(),
        description: req.description,
        trigger_type: req.trigger_type,
        trigger_config: req.trigger_config,
      }
      // Step ids are generated here; the function sets the automation id.
      steps = flattenSteps(randomUUID(), req.steps as BuilderStepInput[]).map((row) => {
        const { automation_id, ...rest } = row
        void automation_id
        return rest
      })
    } else {
      return invalid()
    }

    const { data, error } = await supabaseAdmin().rpc('aglabs_apply_assistant_action', {
      p_id: id,
      p_account_id: accountId,
      p_user_id: userId,
      p_kind: action.kind,
      p_item: item,
      p_steps: steps,
    })
    if (error) throw error
    const result = (data ?? {}) as { href?: string; repeated?: boolean; undone?: boolean; error?: string }
    if (result.error) return invalid()
    return NextResponse.json(
      result.repeated ? { href: result.href, repeated: true, undone: result.undone === true } : { href: result.href },
      { headers },
    )
  } catch (err) {
    if (err instanceof UnauthorizedError || err instanceof ForbiddenError) {
      return toErrorResponse(err)
    }
    console.error('[aglabs/assistant/apply] failed', err)
    return NextResponse.json({ error: 'apply_failed' }, { status: 500, headers })
  }
}
