/**
 * Meta Cloud API adapter for `WhatsAppTransport`.
 *
 * A thin binding of the existing `meta-api.ts` helpers to the
 * provider-neutral contract: credentials are captured once, inputs map
 * 1:1 onto the Meta args, and Meta's `messageId` becomes the common
 * `providerMessageId`. Errors propagate unchanged so every existing
 * caller's error handling and explanation stays identical.
 */

import {
  sendInteractiveButtons,
  sendInteractiveList,
  sendMediaMessage,
  sendReactionMessage,
  sendTemplateMessage,
  sendTextMessage,
  sendTypingIndicator,
} from './meta-api'
import type { WhatsAppTransport } from './transport'

export interface MetaTransportCredentials {
  phoneNumberId: string
  accessToken: string
}

export function createMetaTransport(
  credentials: MetaTransportCredentials
): WhatsAppTransport {
  const { phoneNumberId, accessToken } = credentials

  return {
    provider: 'cloud_api',

    async sendText(input) {
      const result = await sendTextMessage({
        phoneNumberId,
        accessToken,
        to: input.to,
        text: input.text,
        contextMessageId: input.contextMessageId,
      })
      return { providerMessageId: result.messageId }
    },

    async sendMedia(input) {
      const result = await sendMediaMessage({
        phoneNumberId,
        accessToken,
        to: input.to,
        accountId: input.accountId,
        kind: input.kind,
        link: input.link,
        caption: input.caption,
        filename: input.filename,
        contextMessageId: input.contextMessageId,
      })
      return { providerMessageId: result.messageId }
    },

    async sendTemplate(input) {
      const result = await sendTemplateMessage({
        phoneNumberId,
        accessToken,
        to: input.to,
        accountId: input.accountId,
        templateName: input.templateName,
        language: input.language,
        template: input.template,
        messageParams: input.messageParams,
        params: input.params,
        contextMessageId: input.contextMessageId,
      })
      return { providerMessageId: result.messageId }
    },

    async sendInteractiveButtons(input) {
      const result = await sendInteractiveButtons({
        phoneNumberId,
        accessToken,
        to: input.to,
        bodyText: input.bodyText,
        headerText: input.headerText,
        footerText: input.footerText,
        buttons: input.buttons,
        contextMessageId: input.contextMessageId,
      })
      return { providerMessageId: result.messageId }
    },

    async sendInteractiveList(input) {
      const result = await sendInteractiveList({
        phoneNumberId,
        accessToken,
        to: input.to,
        bodyText: input.bodyText,
        buttonLabel: input.buttonLabel,
        headerText: input.headerText,
        footerText: input.footerText,
        sections: input.sections,
        contextMessageId: input.contextMessageId,
      })
      return { providerMessageId: result.messageId }
    },

    async sendReaction(input) {
      const result = await sendReactionMessage({
        phoneNumberId,
        accessToken,
        to: input.to,
        targetMessageId: input.targetMessageId,
        emoji: input.emoji,
      })
      return { providerMessageId: result.messageId }
    },

    async sendTyping(input) {
      await sendTypingIndicator({
        phoneNumberId,
        accessToken,
        messageId: input.messageId,
      })
    },
  }
}
