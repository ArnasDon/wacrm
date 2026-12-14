import { after } from 'next/server'
import { supabaseAdmin } from '@/lib/flows/admin-client'
import { dispatchInboundToAiReply } from '@/lib/ai/auto-reply'
import { loadAiConfig } from '@/lib/ai/config'
import { extractContactFromText } from '@/lib/enquiries/extract-contact'
import {
  recordAttributionEvent,
  upsertEnquiryFromCapture,
} from '@/lib/enquiries/upsert'
import { accountOwnerUserId } from '@/lib/widget/sessions'
import { extractPurposeFromText } from '@/lib/widget/lead-gate'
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
        .select('assigned_agent_id, ai_autoreply_disabled')
        .eq('id', opts.conversationId)
        .maybeSingle()
      if (conv?.assigned_agent_id || conv?.ai_autoreply_disabled) return

      const ownerUserId = await accountOwnerUserId(db, opts.accountId)
      if (!ownerUserId) return

      const aiConfig = widget.ai_enabled
        ? await loadAiConfig(db, opts.accountId).catch(() => null)
        : null

      if (aiConfig?.autoReplyEnabled) {
        await dispatchInboundToAiReply({
          accountId: opts.accountId,
          conversationId: opts.conversationId,
          contactId: opts.contactId,
          configOwnerUserId: ownerUserId,
        })
        return
      }

      // No usable AI credentials / auto-reply off → rule-based fallback
      // so the widget still qualifies without inventing facts.
      if (mode === 'ai_only' || mode === 'hybrid') {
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
