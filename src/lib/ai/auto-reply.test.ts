import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { AiConfig } from './types';

const h = vi.hoisted(() => ({
  loadDecryptedAiConfig: vi.fn(),
  loadConversationChatContext: vi.fn(),
  retrieveAccountKnowledge: vi.fn(),
  generateReply: vi.fn(),
  engineSendText: vi.fn(),
  loadAccountMetaCredentials: vi.fn(),
  sendTypingIndicator: vi.fn(),
  claimAiReplySlot: vi.fn(),
  logAiUsage: vi.fn(),
  listActiveAutomationsForTrigger: vi.fn(),
  getConversationById: vi.fn(),
  updateConversation: vi.fn(),
  listMessages: vi.fn(),
}));

vi.mock('./mongo-helpers', () => ({
  loadDecryptedAiConfig: h.loadDecryptedAiConfig,
  loadConversationChatContext: h.loadConversationChatContext,
  retrieveAccountKnowledge: h.retrieveAccountKnowledge,
}));
vi.mock('./generate', () => ({ generateReply: h.generateReply }));
vi.mock('@/lib/flows/meta-send', () => ({
  engineSendText: h.engineSendText,
  loadAccountMetaCredentials: h.loadAccountMetaCredentials,
}));
vi.mock('@/lib/whatsapp/meta-api', () => ({
  sendTypingIndicator: h.sendTypingIndicator,
}));
vi.mock('@/lib/db/repositories/ai.repo', () => ({
  claimAiReplySlot: h.claimAiReplySlot,
  logAiUsage: h.logAiUsage,
}));
vi.mock('@/lib/db/repositories/automation.repo', () => ({
  listActiveAutomationsForTrigger: h.listActiveAutomationsForTrigger,
}));
vi.mock('@/lib/db/repositories/inbox.repo', () => ({
  getConversationById: h.getConversationById,
  updateConversation: h.updateConversation,
  listMessages: h.listMessages,
}));

import { dispatchInboundToAiReply } from './auto-reply';

const ARGS = {
  accountId: 'acct-1',
  conversationId: 'conv-1',
  contactId: 'contact-1',
  configOwnerUserId: 'user-1',
  inboundMessageId: 'wamid.inbound-1',
};

function aiConfig(overrides: Partial<AiConfig> = {}): AiConfig {
  return {
    provider: 'openai',
    model: 'gpt-test',
    baseUrl: null,
    apiKey: 'sk-test',
    systemPrompt: null,
    isActive: true,
    autoReplyEnabled: true,
    autoReplyMaxPerConversation: 3,
    handoffAgentId: null,
    embeddingsApiKey: null,
    ...overrides,
  };
}

beforeEach(() => {
  vi.clearAllMocks();
  h.getConversationById.mockResolvedValue({
    id: 'conv-1',
    assigned_agent_id: null,
    ai_autoreply_disabled: false,
    ai_reply_count: 0,
  });
  h.listActiveAutomationsForTrigger.mockResolvedValue([]);
  h.claimAiReplySlot.mockResolvedValue(true);
  h.logAiUsage.mockResolvedValue({});
  h.listMessages.mockResolvedValue([
    { sender_type: 'customer', message_id: 'wamid.inbound-1' },
  ]);
  h.loadDecryptedAiConfig.mockResolvedValue(aiConfig());
  h.loadConversationChatContext.mockResolvedValue([{ role: 'user', content: 'hi' }]);
  h.retrieveAccountKnowledge.mockResolvedValue([]);
  h.generateReply.mockResolvedValue({ text: 'Hello!', handoff: false });
  h.engineSendText.mockResolvedValue({ whatsapp_message_id: 'm1' });
  h.loadAccountMetaCredentials.mockResolvedValue({
    phoneNumberId: 'pn-1',
    accessToken: 'tok',
  });
  h.sendTypingIndicator.mockResolvedValue(undefined);
  h.updateConversation.mockResolvedValue({});
});

describe('dispatchInboundToAiReply — eligibility gates', () => {
  it('claims a slot and sends on the happy path', async () => {
    await dispatchInboundToAiReply(ARGS);
    expect(h.claimAiReplySlot).toHaveBeenCalledWith('acct-1', 'conv-1', 3);
    expect(h.engineSendText).toHaveBeenCalledWith(
      expect.objectContaining({ conversationId: 'conv-1', text: 'Hello!' }),
    );
  });

  it('grounds the reply in retrieved knowledge', async () => {
    h.retrieveAccountKnowledge.mockResolvedValue(['Returns accepted within 30 days.']);
    await dispatchInboundToAiReply(ARGS);
    expect(h.retrieveAccountKnowledge).toHaveBeenCalled();
    const systemPrompt = h.generateReply.mock.calls[0][0].systemPrompt as string;
    expect(systemPrompt).toContain('Returns accepted within 30 days.');
  });

  it('stands down when an active message-level automation exists', async () => {
    h.listActiveAutomationsForTrigger.mockImplementation(
      async (_accountId: string, trigger: string) =>
        trigger === 'new_message_received' ? [{ id: 'auto-1' }] : [],
    );
    await dispatchInboundToAiReply(ARGS);
    expect(h.generateReply).not.toHaveBeenCalled();
    expect(h.engineSendText).not.toHaveBeenCalled();
    expect(h.sendTypingIndicator).not.toHaveBeenCalled();
  });

  it('does not send when the atomic slot claim loses the race', async () => {
    h.claimAiReplySlot.mockResolvedValue(false);
    await dispatchInboundToAiReply(ARGS);
    expect(h.claimAiReplySlot).toHaveBeenCalledTimes(1);
    expect(h.engineSendText).not.toHaveBeenCalled();
  });

  it('leaves the reply to the newer run when another inbound arrived', async () => {
    h.listMessages.mockResolvedValue([
      { sender_type: 'customer', message_id: 'wamid.inbound-1' },
      { sender_type: 'customer', message_id: 'wamid.inbound-2' },
    ]);
    await dispatchInboundToAiReply(ARGS);
    expect(h.claimAiReplySlot).not.toHaveBeenCalled();
    expect(h.engineSendText).not.toHaveBeenCalled();
  });

  it('replies when the triggering inbound is still the latest', async () => {
    await dispatchInboundToAiReply(ARGS);
    expect(h.engineSendText).toHaveBeenCalledTimes(1);
  });

  it('skips when AI is off / not configured', async () => {
    h.loadDecryptedAiConfig.mockResolvedValue(null);
    await dispatchInboundToAiReply(ARGS);
    expect(h.generateReply).not.toHaveBeenCalled();
    expect(h.engineSendText).not.toHaveBeenCalled();
  });

  it('skips when auto-reply is disabled for the account', async () => {
    h.loadDecryptedAiConfig.mockResolvedValue(aiConfig({ autoReplyEnabled: false }));
    await dispatchInboundToAiReply(ARGS);
    expect(h.engineSendText).not.toHaveBeenCalled();
  });

  it('skips when a human agent is assigned', async () => {
    h.getConversationById.mockResolvedValue({
      id: 'conv-1',
      assigned_agent_id: 'agent-9',
      ai_autoreply_disabled: false,
      ai_reply_count: 0,
    });
    await dispatchInboundToAiReply(ARGS);
    expect(h.engineSendText).not.toHaveBeenCalled();
    expect(h.sendTypingIndicator).not.toHaveBeenCalled();
  });

  it('skips when auto-reply was disabled on this conversation', async () => {
    h.getConversationById.mockResolvedValue({
      id: 'conv-1',
      assigned_agent_id: null,
      ai_autoreply_disabled: true,
      ai_reply_count: 0,
    });
    await dispatchInboundToAiReply(ARGS);
    expect(h.engineSendText).not.toHaveBeenCalled();
  });

  it('skips when the per-conversation cap is reached', async () => {
    h.getConversationById.mockResolvedValue({
      id: 'conv-1',
      assigned_agent_id: null,
      ai_autoreply_disabled: false,
      ai_reply_count: 3,
    });
    await dispatchInboundToAiReply(ARGS);
    expect(h.engineSendText).not.toHaveBeenCalled();
  });

  it('skips when there is nothing to reply to', async () => {
    h.loadConversationChatContext.mockResolvedValue([]);
    await dispatchInboundToAiReply(ARGS);
    expect(h.generateReply).not.toHaveBeenCalled();
    expect(h.engineSendText).not.toHaveBeenCalled();
    expect(h.sendTypingIndicator).not.toHaveBeenCalled();
  });
});

describe('dispatchInboundToAiReply — typing indicator (#527)', () => {
  it('shows "typing…" on the inbound wamid before calling the LLM', async () => {
    await dispatchInboundToAiReply(ARGS);
    expect(h.loadAccountMetaCredentials).toHaveBeenCalledWith('acct-1');
    expect(h.sendTypingIndicator).toHaveBeenCalledTimes(1);
    expect(h.sendTypingIndicator).toHaveBeenCalledWith({
      phoneNumberId: 'pn-1',
      accessToken: 'tok',
      messageId: 'wamid.inbound-1',
    });
    const typingOrder = h.sendTypingIndicator.mock.invocationCallOrder[0];
    const llmOrder = h.generateReply.mock.invocationCallOrder[0];
    expect(typingOrder).toBeLessThan(llmOrder);
    expect(h.engineSendText).toHaveBeenCalledTimes(1);
  });

  it('still sends the reply when the indicator request fails', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    h.sendTypingIndicator.mockRejectedValue(new Error('Meta API error: 400'));
    await dispatchInboundToAiReply(ARGS);
    expect(h.generateReply).toHaveBeenCalledTimes(1);
    expect(h.engineSendText).toHaveBeenCalledWith(
      expect.objectContaining({ conversationId: 'conv-1', text: 'Hello!' }),
    );
    expect(warn).toHaveBeenCalledWith(
      expect.stringContaining('typing indicator failed'),
      expect.any(Error),
    );
    warn.mockRestore();
  });

  it('still sends the reply when the WhatsApp credentials cannot be loaded', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    h.loadAccountMetaCredentials.mockRejectedValue(
      new Error('WhatsApp not configured for this account'),
    );
    await dispatchInboundToAiReply(ARGS);
    expect(h.sendTypingIndicator).not.toHaveBeenCalled();
    expect(h.engineSendText).toHaveBeenCalledTimes(1);
    warn.mockRestore();
  });

  it('skips the indicator when no inbound wamid is supplied', async () => {
    const { inboundMessageId: _omit, ...legacyArgs } = ARGS;
    void _omit;
    await dispatchInboundToAiReply(legacyArgs);
    expect(h.sendTypingIndicator).not.toHaveBeenCalled();
    expect(h.loadAccountMetaCredentials).not.toHaveBeenCalled();
    expect(h.engineSendText).toHaveBeenCalledTimes(1);
  });

  it('does not fire when a gate short-circuits before the LLM', async () => {
    h.loadDecryptedAiConfig.mockResolvedValue(aiConfig({ autoReplyEnabled: false }));
    await dispatchInboundToAiReply(ARGS);
    expect(h.sendTypingIndicator).not.toHaveBeenCalled();
    expect(h.loadAccountMetaCredentials).not.toHaveBeenCalled();
  });
});

describe('dispatchInboundToAiReply — handoff', () => {
  it('disables auto-reply, writes a summary, and does not send on handoff', async () => {
    h.generateReply.mockResolvedValue({ text: '', handoff: true });
    await dispatchInboundToAiReply(ARGS);
    expect(h.engineSendText).not.toHaveBeenCalled();
    expect(h.claimAiReplySlot).not.toHaveBeenCalled();
    expect(h.updateConversation).toHaveBeenCalledWith(
      'acct-1',
      null,
      'conv-1',
      expect.objectContaining({
        aiAutoreplyDisabled: true,
        aiHandoffSummary: expect.stringContaining('AI agent handed off'),
      }),
    );
    expect(h.updateConversation.mock.calls[0][3]).not.toHaveProperty(
      'assignedAgentId',
    );
  });

  it('routes to the configured handoff agent on handoff', async () => {
    h.loadDecryptedAiConfig.mockResolvedValue(
      aiConfig({ handoffAgentId: 'agent-7' }),
    );
    h.generateReply.mockResolvedValue({ text: '', handoff: true });
    await dispatchInboundToAiReply(ARGS);
    expect(h.updateConversation).toHaveBeenCalledWith(
      'acct-1',
      null,
      'conv-1',
      expect.objectContaining({
        aiAutoreplyDisabled: true,
        assignedAgentId: 'agent-7',
      }),
    );
  });
});
