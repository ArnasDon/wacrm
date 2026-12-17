import { NextResponse } from 'next/server'
import {
  getCurrentAccount,
  requireRole,
  toErrorResponse,
} from '@/lib/auth/account'
import { checkRateLimit, rateLimitResponse, RATE_LIMITS } from '@/lib/rate-limit'
import { encrypt, decrypt } from '@/lib/whatsapp/encryption'
import { validateAiCredentials } from '@/lib/ai/validate'
import { embedTexts } from '@/lib/ai/embeddings'
import {
  AI_ACCOUNT_SETTINGS_COLUMNS,
  DEFAULT_AI_ACCOUNT_SETTINGS,
  MAX_AI_CONTEXT_MESSAGES,
  MAX_AUTO_REPLIES_PER_CONVERSATION,
  isAiSummaryTimeZone,
  readAiAccountSettings,
  type AiAccountSettingsRow,
} from '@/lib/ai/settings'
import { AiError, type AiProvider } from '@/lib/ai/types'
import { supabaseAdmin } from '@/lib/supabase/admin'

const BOOLEAN_SETTINGS = [
  'auto_reply_unlimited',
  'auto_reply_resume_idle',
  'reply_read_images',
  'reply_read_pdfs',
  'summary_read_images',
  'summary_read_pdfs',
  'summary_on_close',
  'summary_daily_enabled',
] as const

function bad(message: string) {
  return NextResponse.json({ error: message }, { status: 400 })
}

/**
 * GET /api/ai/config
 *
 * Any member may read the config so the inbox/settings can reflect
 * whether AI is set up. The encrypted key is NEVER returned — only a
 * `has_key` flag; the settings form shows a masked placeholder.
 */
export async function GET() {
  try {
    const { accountId, role } = await getCurrentAccount()
    const supabase = supabaseAdmin()

    const { data, error } = await supabase
      .from('ai_configs')
      // `api_key` is selected only to derive `has_key` — it is stripped
      // out below and never returned to the client.
      .select(
        `provider, model, system_prompt, is_active, auto_reply_enabled, handoff_agent_id, api_key, embeddings_api_key, ${AI_ACCOUNT_SETTINGS_COLUMNS}` as const,
      )
      .eq('account_id', accountId)
      .maybeSingle()

    if (error) {
      console.error('[ai/config GET] fetch error:', error.code)
      return NextResponse.json(
        { error: 'Failed to load AI configuration' },
        { status: 500 },
      )
    }

    if (!data) return NextResponse.json({ configured: false })
    // The keys are selected only to derive the has_* flags; neither is
    // returned to the client.
    if (role !== 'admin' && role !== 'owner') {
      return NextResponse.json({ configured: true, is_active: data.is_active, auto_reply_enabled: data.auto_reply_enabled })
    }
    const { api_key, embeddings_api_key, ...safe } = data
    return NextResponse.json({
      configured: true,
      has_key: !!api_key,
      has_embeddings_key: !!embeddings_api_key,
      ...safe,
    })
  } catch (err) {
    return toErrorResponse(err)
  }
}

/**
 * POST /api/ai/config  (admin+)
 *
 * Upsert the account's AI config. Validates the key with the provider
 * before persisting (mirrors the WhatsApp config verifying with Meta
 * first), then stores the key AES-256-GCM-encrypted. When `api_key` is
 * omitted the existing stored key is reused (the form sends it only
 * when the user re-enters it).
 */
export async function POST(request: Request) {
  try {
    const { accountId, userId, role, supabase: viewer } = await requireRole('admin')
    const supabase = supabaseAdmin(userId)

    const limit = checkRateLimit(`ai-config:${userId}`, RATE_LIMITS.adminAction)
    if (!limit.success) return rateLimitResponse(limit)

    const body = await request.json().catch(() => null)
    if (!body || typeof body !== 'object') return bad('Invalid request body')

    const provider = body.provider as AiProvider
    if (provider !== 'openai' && provider !== 'anthropic') {
      return bad('provider must be "openai" or "anthropic"')
    }
    const model = typeof body.model === 'string' ? body.model.trim() : ''
    if (!model) return bad('model is required')

    const systemPrompt =
      typeof body.system_prompt === 'string' && body.system_prompt.trim()
        ? body.system_prompt.trim()
        : null
    const isActive = body.is_active === true
    const autoReplyEnabled = body.auto_reply_enabled === true

    // Omitted settings preserve the saved values. On a new config the
    // database supplies the account defaults.
    const settingsPatch: Partial<AiAccountSettingsRow> = {}
    if ('auto_reply_max_per_conversation' in body) {
      const requested = Number(body.auto_reply_max_per_conversation)
      const maxPer = Number.isFinite(requested)
        ? requested
        : DEFAULT_AI_ACCOUNT_SETTINGS.autoReplyMaxPerConversation
      settingsPatch.auto_reply_max_per_conversation = Math.min(
        MAX_AUTO_REPLIES_PER_CONVERSATION,
        Math.max(1, Math.floor(maxPer)),
      )
    }
    if ('auto_reply_reset_hours' in body) {
      if (!Number.isInteger(body.auto_reply_reset_hours) || body.auto_reply_reset_hours < 1 || body.auto_reply_reset_hours > 720) {
        return bad('Reset period must be between 1 and 720 hours')
      }
      settingsPatch.auto_reply_reset_hours = body.auto_reply_reset_hours
    }
    if ('commercial_memory_days' in body) {
      if (!Number.isInteger(body.commercial_memory_days) || body.commercial_memory_days < 1 || body.commercial_memory_days > 365) {
        return bad('Memory retention must be between 1 and 365 days')
      }
      settingsPatch.commercial_memory_days = body.commercial_memory_days
    }
    if ('context_messages' in body) {
      const count = body.context_messages
      if (!Number.isInteger(count) || count < 1 || count > MAX_AI_CONTEXT_MESSAGES) {
        return bad(`context_messages must be an integer between 1 and ${MAX_AI_CONTEXT_MESSAGES}`)
      }
      settingsPatch.context_messages = count
    }
    for (const setting of BOOLEAN_SETTINGS) {
      if (!(setting in body)) continue
      const value = body[setting]
      if (typeof value !== 'boolean') return bad(`${setting} must be a boolean`)
      settingsPatch[setting] = value
    }
    if ('summary_daily_time' in body) {
      const time = body.summary_daily_time
      if (typeof time !== 'string' || !/^(?:[01]\d|2[0-3]):[0-5]\d(?::00)?$/.test(time)) {
        return bad('summary_daily_time must be a local time in HH:mm format')
      }
      settingsPatch.summary_daily_time = time.slice(0, 5)
    }
    if ('summary_time_zone' in body) {
      const zone = typeof body.summary_time_zone === 'string' ? body.summary_time_zone.trim() : ''
      if (!isAiSummaryTimeZone(zone)) {
        return bad('summary_time_zone must be a valid named time zone')
      }
      settingsPatch.summary_time_zone = zone
    }

    // Handoff routing target for auto-reply. A non-empty string must be a
    // member of this account (else the conversation would be assigned to a
    // stranger); an empty string / null means "leave unassigned" (the
    // shared queue). Absent → left unchanged on update below.
    const rawHandoff =
      typeof body.handoff_agent_id === 'string' ? body.handoff_agent_id.trim() : ''
    const handoffProvided = 'handoff_agent_id' in body
    let handoffAgentId: string | null = null
    if (rawHandoff) {
      const { data: member } = await viewer
        .from('profiles')
        .select('user_id')
        .eq('account_id', accountId)
        .eq('user_id', rawHandoff)
        .maybeSingle()
      if (!member) return bad('handoff_agent_id must be a member of this account')
      handoffAgentId = rawHandoff
    }

    const rawKey = typeof body.api_key === 'string' ? body.api_key.trim() : ''

    // Embeddings key (optional, for semantic KB search): a non-empty
    // string sets/replaces it; an explicit null clears it; absent leaves
    // it unchanged. The form only sends it when the admin edits it.
    const rawEmbeddingsKey =
      typeof body.embeddings_api_key === 'string'
        ? body.embeddings_api_key.trim()
        : ''
    const clearEmbeddingsKey = body.embeddings_api_key === null

    // Reuse the stored key when the form didn't send a fresh one.
    const { data: existing } = await supabase
      .from('ai_configs')
      .select('id, provider, model, api_key')
      .eq('account_id', accountId)
      .maybeSingle()

    const credentialsChanged = !existing || Boolean(rawKey) ||
      provider !== existing.provider || model !== existing.model
    if (role !== 'owner' && (credentialsChanged || rawEmbeddingsKey || clearEmbeddingsKey)) {
      return NextResponse.json({ error: 'Only the owner can manage AI integration credentials.' }, { status: 403 })
    }

    if (credentialsChanged) {
      let apiKeyPlain = rawKey
      if (!apiKeyPlain && existing?.api_key) {
        try {
          apiKeyPlain = decrypt(existing.api_key)
        } catch {
          return bad('Stored API key could not be decrypted — re-enter your key.')
        }
      }
      if (!apiKeyPlain) return bad('api_key is required')
      try {
        await validateAiCredentials({
          ...readAiAccountSettings(settingsPatch),
          provider,
          model,
          apiKey: apiKeyPlain,
          systemPrompt,
          isActive,
          autoReplyEnabled,
          handoffAgentId: null,
          embeddingsApiKey: null,
        })
      } catch (err) {
        if (err instanceof AiError) {
          return NextResponse.json(
            { error: err.message, code: err.code },
            { status: 400 },
          )
        }
        console.error('[ai/config POST] validation error:', err)
        return bad('Could not validate the API key with the provider.')
      }
    }

    // Validate a new embeddings key before storing (a cheap 1-input
    // embed), same "verify before save" discipline as the chat key.
    if (rawEmbeddingsKey) {
      try {
        await embedTexts(rawEmbeddingsKey, ['ping'])
      } catch (err) {
        if (err instanceof AiError) {
          return NextResponse.json(
            { error: `Embeddings key: ${err.message}`, code: err.code, field: 'embeddings_api_key' },
            { status: 400 },
          )
        }
        console.error('[ai/config POST] embeddings validation error:', err)
        return bad('Could not validate the embeddings key.')
      }
    }

    const encryptedKey = rawKey ? encrypt(rawKey) : null
    const shared: Record<string, unknown> = {
      provider,
      model,
      system_prompt: systemPrompt,
      is_active: isActive,
      auto_reply_enabled: autoReplyEnabled,
      ...settingsPatch,
    }
    // Only touch the handoff target when the form actually sent the field,
    // so a partial save (e.g. flipping a toggle) doesn't wipe it.
    if (handoffProvided) shared.handoff_agent_id = handoffAgentId
    if (rawEmbeddingsKey) {
      shared.embeddings_api_key = encrypt(rawEmbeddingsKey)
    } else if (clearEmbeddingsKey) {
      shared.embeddings_api_key = null
    }

    if (existing) {
      const { error: upErr } = await supabase
        .from('ai_configs')
        .update(encryptedKey ? { ...shared, api_key: encryptedKey } : shared)
        .eq('account_id', accountId)
      if (upErr) {
        console.error('[ai/config POST] update error:', upErr.code)
        return NextResponse.json(
          { error: 'Failed to save AI configuration' },
          { status: 500 },
        )
      }
    } else {
      const { error: insErr } = await supabase.from('ai_configs').insert({
        account_id: accountId,
        created_by: userId,
        api_key: encryptedKey, // guaranteed non-null: rawKey required when no existing row
        ...shared,
      })
      if (insErr) {
        console.error('[ai/config POST] insert error:', insErr.code)
        return NextResponse.json(
          { error: 'Failed to save AI configuration' },
          { status: 500 },
        )
      }
    }

    return NextResponse.json({ success: true })
  } catch (err) {
    return toErrorResponse(err)
  }
}

/**
 * DELETE /api/ai/config  (admin+)
 *
 * Removes the account's AI config (turns everything off and forgets the
 * key). Also used to recover from a corrupted encrypted key.
 */
export async function DELETE() {
  try {
    const { accountId, userId } = await requireRole('owner')
    const supabase = supabaseAdmin(userId)
    const { error } = await supabase
      .from('ai_configs')
      .delete()
      .eq('account_id', accountId)
    if (error) {
      console.error('[ai/config DELETE] error:', error.code)
      return NextResponse.json(
        { error: 'Failed to delete AI configuration' },
        { status: 500 },
      )
    }
    return NextResponse.json({ success: true })
  } catch (err) {
    return toErrorResponse(err)
  }
}
