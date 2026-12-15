import { after } from 'next/server'
import { supabaseAdmin } from '@/lib/flows/admin-client'
import { dispatchInboundToAiReply } from '@/lib/ai/auto-reply'
import { loadAiConfig } from '@/lib/ai/config'
import { buildConversationContext } from '@/lib/ai/context'
import {
  allowZeroCostFaqReply,
} from '@/lib/ai/conversation-engine'
import {
  buildContextualSearchQuery,
  buildSearchVariants,
  isStandaloneFaqQuery,
} from '@/lib/ai/contextual-query'
import { retrieveKnowledge } from '@/lib/ai/knowledge'
import { shouldRetrieveKnowledge } from '@/lib/ai/knowledge-policy'
import { extractContactFromText } from '@/lib/enquiries/extract-contact'
import {
  recordAttributionEvent,
  upsertEnquiryFromCapture,
} from '@/lib/enquiries/upsert'
import { persistBotMessage } from '@/lib/whatsapp/engine-send'
import { accountOwnerUserId } from '@/lib/widget/sessions'
import {
  evaluateLeadGate,
  extractPurposeFromText,
} from '@/lib/widget/lead-gate'
import {
  formatFaqLocalReply,
  isStrongRelevantFaqHit,
} from '@/lib/widget/faq-reply'
import { dispatchWebsiteRuleBot } from '@/lib/widget/rule-bot'
import type { WebsiteWidget } from '@/lib/widget/types'

export interface WebsiteAttributionPayload {
  utmSource?: string | null
  utmMedium?: string | null
  utmCampaign?: string | null
  utmContent?: string | null
  utmTerm?: string | null
  landingPage?: string | null
  referrer?: string | null
  gclid?: string | null
  fbclid?: string | null
  msclkid?: string | null
  marketingPlatform?: string | null
}

/**
 * Post-persist handlers for website-chat visitor messages.
 * Respects widget reply_mode; reuses account AI config + KB via
 * dispatchInboundToAiReply; falls back to rule-bot without AI keys.
 */
export function scheduleWebsiteInboundDispatch(opts: {
  accountId: string
  conversationId: string
  contactId: string
  text: string
  widget: WebsiteWidget
  attribution?: WebsiteAttributionPayload | null
}): void {
  after(async () => {
    try {
      if (!opts.text.trim()) return
      const db = supabaseAdmin()
      const widget = opts.widget
      const mode = (widget as WebsiteWidget & { reply_mode?: string })
        .reply_mode ?? (widget.ai_enabled ? 'hybrid' : 'human_only')

      const extracted = extractContactFromText(opts.text)
      const purpose = extractPurposeFromText(opts.text)

      if (extracted.name || extracted.email || extracted.phone) {
        const patch: Record<string, unknown> = {}
        if (extracted.name) patch.name = extracted.name
        if (extracted.email) patch.email = extracted.email
        if (extracted.phone) patch.phone = extracted.phone
        await db.from('contacts').update(patch).eq('id', opts.contactId)
      }

      const { data: contactNow } = await db
        .from('contacts')
        .select('name, email, phone')
        .eq('id', opts.contactId)
        .maybeSingle()

      const enquiry = await upsertEnquiryFromCapture(db, {
        accountId: opts.accountId,
        contactId: opts.contactId,
        conversationId: opts.conversationId,
        siteId: widget.site_id,
        widgetId: widget.id,
        channel: 'website',
        name: extracted.name || contactNow?.name,
        email: extracted.email || contactNow?.email,
        phone: extracted.phone || contactNow?.phone,
        requirement: opts.text.slice(0, 500),
        projectOrProduct: purpose,
        source: 'website_chat',
      })

      if (enquiry?.created && opts.attribution) {
        await recordAttributionEvent(db, {
          accountId: opts.accountId,
          enquiryId: enquiry.enquiryId,
          isFirstTouch: true,
          marketingPlatform: opts.attribution.marketingPlatform ?? 'unknown',
          communicationChannel: 'website',
          utmSource: opts.attribution.utmSource,
          utmMedium: opts.attribution.utmMedium,
          utmCampaign: opts.attribution.utmCampaign,
          utmContent: opts.attribution.utmContent,
          utmTerm: opts.attribution.utmTerm,
          landingPage: opts.attribution.landingPage,
          referrer: opts.attribution.referrer,
          gclid: opts.attribution.gclid,
          fbclid: opts.attribution.fbclid,
          msclkid: opts.attribution.msclkid,
          siteId: widget.site_id,
          widgetId: widget.id,
          raw: opts.attribution as unknown as Record<string, unknown>,
        })
      } else if (enquiry && !enquiry.created && opts.attribution) {
        await recordAttributionEvent(db, {
          accountId: opts.accountId,
          enquiryId: enquiry.enquiryId,
          isFirstTouch: false,
          marketingPlatform: opts.attribution.marketingPlatform ?? 'unknown',
          communicationChannel: 'website',
          utmSource: opts.attribution.utmSource,
          utmMedium: opts.attribution.utmMedium,
          utmCampaign: opts.attribution.utmCampaign,
          landingPage: opts.attribution.landingPage,
          referrer: opts.attribution.referrer,
          gclid: opts.attribution.gclid,
          siteId: widget.site_id,
          widgetId: widget.id,
          raw: opts.attribution as unknown as Record<string, unknown>,
        })
      }

      if (mode === 'human_only') return

      const { data: conv } = await db
        .from('conversations')
        .select('assigned_agent_id, ai_autoreply_disabled, ai_reply_count')
        .eq('id', opts.conversationId)
        .eq('account_id', opts.accountId)
        .maybeSingle()
      if (!conv) return
      // Business rules: no bot replies after human takeover / handoff pause.
      if (conv.assigned_agent_id || conv.ai_autoreply_disabled) return
      // Align with rule-bot cap so FAQ local replies cannot run unbounded.
      if ((conv.ai_reply_count ?? 0) >= 12) return

      const ownerUserId = await accountOwnerUserId(db, opts.accountId)
      if (!ownerUserId) return

      const aiConfig = widget.ai_enabled
        ? await loadAiConfig(db, opts.accountId).catch(() => null)
        : null

      // Conversation-aware FAQ retrieval (history + contextual search query).
      const gate = evaluateLeadGate({
        name: extracted.name || contactNow?.name,
        email: extracted.email || contactNow?.email,
        phone: extracted.phone || contactNow?.phone,
        purpose,
      })
      const history = await buildConversationContext(
        db,
        opts.conversationId,
        undefined,
        opts.accountId,
      ).catch(() => [])
      const searchQuery = buildContextualSearchQuery(history, { purpose })
      const faqMatches: string[] = []
      if (
        gate.identityReady &&
        shouldRetrieveKnowledge({
          queryText: opts.text,
          identityReady: true,
        })
      ) {
        const variants = buildSearchVariants(history, { purpose })
        const seen = new Set<string>()
        for (const variant of variants.slice(0, 3)) {
          const batch = await retrieveKnowledge(
            db,
            opts.accountId,
            // FTS-only for the public path — avoids an embeddings call per turn.
            { embeddingsApiKey: null },
            variant || opts.text,
          ).catch(() => [])
          for (const para of batch) {
            const key = para.trim().slice(0, 160).toLowerCase()
            if (seen.has(key)) continue
            seen.add(key)
            faqMatches.push(para)
          }
          if (faqMatches.length >= 12) break
        }
      }

      const canBotReply = mode === 'ai_only' || mode === 'hybrid'
      const aiOn = Boolean(aiConfig?.autoReplyEnabled)
      const zeroCostOk =
        allowZeroCostFaqReply({
          latestUserText: opts.text,
          aiEnabled: aiOn,
        }) && isStandaloneFaqQuery(opts.text)

      // One strong, relevant, standalone FAQ hit → $0 direct reply.
      // Keyword length alone is not enough; follow-ups never take this
      // shortcut when AI is on.
      if (
        canBotReply &&
        zeroCostOk &&
        isStrongRelevantFaqHit(searchQuery || opts.text, faqMatches)
      ) {
        const reply = formatFaqLocalReply(faqMatches)
        if (reply) {
          await persistBotMessage(db, {
            accountId: opts.accountId,
            conversationId: opts.conversationId,
            row: {
              content_type: 'text',
              content_text: reply,
              message_id: `web_faq_${crypto.randomUUID()}`,
              status: 'sent',
              ai_generated: false,
            },
            lastMessageText: reply,
          })
          const { data: convRow } = await db
            .from('conversations')
            .select('ai_reply_count')
            .eq('id', opts.conversationId)
            .maybeSingle()
          await db
            .from('conversations')
            .update({
              ai_reply_count: (convRow?.ai_reply_count ?? 0) + 1,
              last_reply_at: new Date().toISOString(),
            })
            .eq('id', opts.conversationId)
          return
        }
      }

      if (aiOn) {
        await dispatchInboundToAiReply({
          accountId: opts.accountId,
          conversationId: opts.conversationId,
          contactId: opts.contactId,
          configOwnerUserId: ownerUserId,
          // Contextual FAQ set (may be empty) — never the full library.
          // Auto-reply engine also rebuilds history + may refine retrieval
          // when override is empty and identity allows.
          knowledgeOverride: faqMatches.length > 0 ? faqMatches : undefined,
        })
        return
      }

      // AI off: still answer from matched FAQs when we have them.
      if (canBotReply && faqMatches.length > 0) {
        const reply = formatFaqLocalReply(faqMatches)
        if (reply) {
          await persistBotMessage(db, {
            accountId: opts.accountId,
            conversationId: opts.conversationId,
            row: {
              content_type: 'text',
              content_text: reply,
              message_id: `web_faq_${crypto.randomUUID()}`,
              status: 'sent',
              ai_generated: false,
            },
            lastMessageText: reply,
          })
          const { data: convRow } = await db
            .from('conversations')
            .select('ai_reply_count')
            .eq('id', opts.conversationId)
            .maybeSingle()
          await db
            .from('conversations')
            .update({
              ai_reply_count: (convRow?.ai_reply_count ?? 0) + 1,
              last_reply_at: new Date().toISOString(),
            })
            .eq('id', opts.conversationId)
          return
        }
      }

      // No FAQ match and no AI → rule-based qualification fallback.
      if (canBotReply) {
        await dispatchWebsiteRuleBot({
          db,
          accountId: opts.accountId,
          conversationId: opts.conversationId,
          contactId: opts.contactId,
          widget,
          visitorText: opts.text,
          extracted,
        })
      }
    } catch (err) {
      console.error('[widget inbound-dispatch]', err)
    }
  })
}
