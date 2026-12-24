import { claimAiReplySlot, logAiUsage } from '@/lib/db/repositories/ai.repo';
import { listActiveAutomationsForTrigger } from '@/lib/db/repositories/automation.repo';
import {
  getConversationById,
  listMessages,
  updateConversation,
} from '@/lib/db/repositories/inbox.repo';
import {
  loadConversationChatContext,
  loadDecryptedAiConfig,
  retrieveAccountKnowledge,
} from './mongo-helpers';
import { generateReply } from './generate';
import { buildSystemPrompt } from './defaults';
import { buildHandoffSummary } from './handoff';
import { latestUserMessage } from './query';
import {
  engineSendText,
  loadAccountMetaCredentials,
} from '@/lib/flows/meta-send';
import { sendTypingIndicator } from '@/lib/whatsapp/meta-api';
import { checkRateLimit, RATE_LIMITS } from '@/lib/rate-limit';

interface DispatchArgs {
  accountId: string;
  conversationId: string;
  contactId: string;
  configOwnerUserId: string;
  inboundMessageId?: string;
}

export async function dispatchInboundToAiReply(
  args: DispatchArgs,
): Promise<void> {
  const {
    accountId,
    conversationId,
    contactId,
    configOwnerUserId,
    inboundMessageId,
  } = args;

  try {
    const config = await loadDecryptedAiConfig(accountId);
    if (!config || !config.autoReplyEnabled) return;

    const [newMsgAutos, keywordAutos] = await Promise.all([
      listActiveAutomationsForTrigger(accountId, 'new_message_received'),
      listActiveAutomationsForTrigger(accountId, 'keyword_match'),
    ]);
    if (newMsgAutos.length > 0 || keywordAutos.length > 0) return;

    const conv = await getConversationById(accountId, conversationId);
    if (!conv) return;
    if (conv.assigned_agent_id) return;
    if (conv.ai_autoreply_disabled) return;
    if (conv.ai_reply_count >= config.autoReplyMaxPerConversation) return;

    const messages = await loadConversationChatContext(accountId, conversationId);
    if (messages.length === 0) return;

    const acctLimit = checkRateLimit(
      `ai-autoreply:${accountId}`,
      RATE_LIMITS.aiAutoReplyAccount,
    );
    if (!acctLimit.success) {
      console.warn(
        `[ai auto-reply] account ${accountId} hit the per-account rate limit — skipping this inbound.`,
      );
      return;
    }

    if (inboundMessageId) {
      await showTypingIndicator(accountId, inboundMessageId);
    }

    const knowledge = await retrieveAccountKnowledge(
      accountId,
      latestUserMessage(messages),
    );

    const systemPrompt = buildSystemPrompt({
      userPrompt: config.systemPrompt,
      mode: 'auto_reply',
      knowledge,
    });

    const { text, handoff, usage } = await generateReply({
      config,
      systemPrompt,
      messages,
    });

    if (usage) {
      void logAiUsage(accountId, {
        conversationId,
        mode: 'auto_reply',
        provider: config.provider,
        model: config.model,
        promptTokens: usage.promptTokens,
        completionTokens: usage.completionTokens,
        totalTokens: usage.totalTokens,
      }).catch((err) => console.error('[ai usage] log failed:', err));
    }

    if (handoff || !text) {
      const summary = buildHandoffSummary({
        messages,
        replyCount: conv.ai_reply_count ?? 0,
      });
      await updateConversation(accountId, null, conversationId, {
        aiAutoreplyDisabled: true,
        aiHandoffSummary: summary,
        ...(config.handoffAgentId && !conv.assigned_agent_id
          ? { assignedAgentId: config.handoffAgentId }
          : {}),
      });
      return;
    }

    if (
      inboundMessageId &&
      (await hasNewerInbound(accountId, conversationId, inboundMessageId))
    ) {
      return;
    }

    const claimed = await claimAiReplySlot(
      accountId,
      conversationId,
      config.autoReplyMaxPerConversation,
    );
    if (!claimed) return;

    await engineSendText({
      accountId,
      userId: configOwnerUserId,
      conversationId,
      contactId,
      text,
      aiGenerated: true,
    });
  } catch (err) {
    console.error('[ai auto-reply] dispatch failed:', err);
  }
}

async function hasNewerInbound(
  accountId: string,
  conversationId: string,
  inboundMessageId: string,
): Promise<boolean> {
  const recent = await listMessages(accountId, conversationId, { limit: 10 });
  const lastCustomer = [...recent]
    .reverse()
    .find((m) => m.sender_type === 'customer');
  if (!lastCustomer) return false;
  return lastCustomer.message_id !== inboundMessageId;
}

async function showTypingIndicator(
  accountId: string,
  inboundMessageId: string,
): Promise<void> {
  try {
    const { phoneNumberId, accessToken } = await loadAccountMetaCredentials(accountId);
    await sendTypingIndicator({
      phoneNumberId,
      accessToken,
      messageId: inboundMessageId,
    });
  } catch (err) {
    console.warn('[ai auto-reply] typing indicator failed (continuing):', err);
  }
}
