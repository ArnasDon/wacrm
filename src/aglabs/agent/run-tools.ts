// AG LABS: runs the customer-service agent's tools after its turn
// (migration 9019, rules in ./tools). Called from upstream's auto-reply
// with one line; never throws and never delays the reply to the customer.
import type { SupabaseClient } from '@supabase/supabase-js'
import { generateReply } from '@/lib/ai/generate'
import { logAiUsage } from '@/lib/ai/usage'
import type { AiConfig, ChatMessage } from '@/lib/ai/types'
import { addContactTagAndDispatch } from '@/lib/contacts/tag-events'
import {
  normalizeAgentTools,
  parseToolsAnswer,
  planIsEmpty,
  planToolActions,
  toolsNote,
  toolsPrompt,
  transcript,
  type ToolPipeline,
  type ToolState,
  type Turn,
} from './tools'

export interface AgentToolsArgs {
  db: SupabaseClient
  accountId: string
  conversationId: string
  contactId: string
  /** Author of the deal and the note (the account's WhatsApp config owner). */
  userId: string
  config: AiConfig
  messages: ChatMessage[]
  /** The agent's answer this turn, when it wrote one. */
  reply: string | null
}

async function loadState(
  db: SupabaseClient,
  accountId: string,
  contactId: string,
): Promise<(ToolState & { agentName: string }) | null> {
  const { data: settings } = await db
    .from('aglabs_assistant')
    .select('agent_tools, agent_name')
    .eq('account_id', accountId)
    .maybeSingle()
  const tools = normalizeAgentTools(settings ? settings.agent_tools : undefined)
  if (tools.length === 0) return null

  const [contact, contactTags, tags, pipelines, deal, account] = await Promise.all([
    db.from('contacts').select('name, email').eq('id', contactId).eq('account_id', accountId).maybeSingle(),
    db.from('contact_tags').select('tag_id').eq('contact_id', contactId),
    db.from('tags').select('id, name').eq('account_id', accountId).order('name').limit(60),
    db
      .from('pipelines')
      .select('id, name, created_at, pipeline_stages(id, name, position)')
      .eq('account_id', accountId)
      .order('created_at')
      .limit(5),
    db
      .from('deals')
      .select('id, title, value, pipeline_id, stage_id')
      .eq('account_id', accountId)
      .eq('contact_id', contactId)
      .eq('status', 'open')
      .order('updated_at', { ascending: false })
      .limit(1)
      .maybeSingle(),
    db.from('accounts').select('default_currency').eq('id', accountId).maybeSingle(),
  ])
  if (!contact.data) return null

  type StageRow = { id: string; name: string; position: number }
  const funnels: ToolPipeline[] = (pipelines.data ?? []).map((p) => ({
    id: p.id as string,
    name: p.name as string,
    stages: ((p.pipeline_stages ?? []) as StageRow[])
      .slice()
      .sort((a, b) => a.position - b.position)
      .map((s) => ({ id: s.id, name: s.name, position: s.position })),
  }))

  return {
    tools,
    agentName: (settings?.agent_name as string | null)?.trim() || 'Atendimento',
    contact: {
      name: contact.data.name ?? null,
      email: contact.data.email ?? null,
      tagIds: (contactTags.data ?? []).map((t) => t.tag_id as string),
    },
    tags: (tags.data ?? []).map((t) => ({ id: t.id as string, name: t.name as string })),
    pipelines: funnels,
    openDeal: deal.data
      ? {
          id: deal.data.id as string,
          title: deal.data.title as string,
          value: Number(deal.data.value) || 0,
          pipelineId: deal.data.pipeline_id as string,
          stageId: deal.data.stage_id as string,
        }
      : null,
    currency: (account.data?.default_currency as string | null) ?? 'BRL',
  }
}

export async function runAgentTools(args: AgentToolsArgs): Promise<void> {
  const { db, accountId, conversationId, contactId, userId, config } = args
  try {
    const state = await loadState(db, accountId, contactId)
    if (!state) return
    const system = toolsPrompt(state)
    if (!system) return

    const turns: Turn[] = args.messages.map((m) => ({ role: m.role, content: m.content }))
    if (args.reply?.trim()) turns.push({ role: 'assistant', content: args.reply })
    if (!turns.some((t) => t.role === 'user')) return

    const { text, usage } = await generateReply({
      config,
      systemPrompt: system,
      messages: [{ role: 'user', content: transcript(turns) }],
    })
    void logAiUsage(db, {
      accountId,
      conversationId,
      mode: 'auto_reply',
      provider: config.provider,
      model: config.model,
      usage,
    })

    const plan = planToolActions(parseToolsAnswer(text), state, turns)
    if (planIsEmpty(plan)) return

    const done: Parameters<typeof toolsNote>[1] = { tags: [] }

    if (plan.name || plan.email) {
      // Conditional writes: a field filled by the team meanwhile stays.
      if (plan.email) {
        const { data } = await db
          .from('contacts')
          .update({ email: plan.email, updated_at: new Date().toISOString() })
          .eq('id', contactId)
          .eq('account_id', accountId)
          .or('email.is.null,email.eq.')
          .select('id')
        if (data?.length) done.email = plan.email
      }
      if (plan.name) {
        const update = db
          .from('contacts')
          .update({ name: plan.name, updated_at: new Date().toISOString() })
          .eq('id', contactId)
          .eq('account_id', accountId)
        const { data } = await (state.contact.name === null
          ? update.is('name', null)
          : update.eq('name', state.contact.name)
        ).select('id')
        if (data?.length) done.name = plan.name
      }
    }

    for (const tagId of plan.tagIds) {
      try {
        const result = await addContactTagAndDispatch({ db, accountId, contactId, tagId })
        const tag = state.tags.find((t) => t.id === tagId)
        if (result.added && tag) done.tags.push(tag.name)
      } catch (err) {
        console.warn('[aglabs/agent-tools] tag not added:', err)
      }
    }

    if (plan.deal) {
      const d = plan.deal
      const { data, error } = await db.rpc('aglabs_agent_deal', {
        p_account_id: accountId,
        p_user_id: userId,
        p_contact_id: contactId,
        p_conversation_id: conversationId,
        p_action: d.action,
        p_stage_id: d.stageId,
        p_title: d.action === 'create' ? d.title : null,
        p_value: d.value,
        p_deal_id: d.action === 'move' ? d.dealId : null,
      })
      if (error) {
        console.error('[aglabs/agent-tools] deal failed:', error)
      } else if (data && typeof data === 'object' && 'deal_id' in data) {
        const stage = state.pipelines.flatMap((p) => p.stages).find((s) => s.id === d.stageId)
        done.deal = {
          action: d.action,
          title: d.action === 'create' ? d.title : (state.openDeal?.title ?? ''),
          stage: stage?.name ?? '',
          value: d.value,
        }
      }
    }

    const note = toolsNote(state.agentName, done, state.currency)
    if (note) {
      await db.from('contact_notes').insert({
        contact_id: contactId,
        account_id: accountId,
        user_id: userId,
        note_text: note,
      })
    }
  } catch (err) {
    console.error('[aglabs/agent-tools] failed:', err)
  }
}
