import type { ClientSession } from 'mongoose';
import { withTransaction } from '../transaction';
import {
  AiKnowledgeChunkModel,
  AiKnowledgeDocumentModel,
  AiUsageLogModel,
  AutomationLogModel,
  AutomationModel,
  AutomationPendingExecutionModel,
  BroadcastModel,
  BroadcastRecipientModel,
  ContactModel,
  ContactNoteModel,
  ConversationModel,
  CustomFieldModel,
  DealModel,
  FlowModel,
  FlowRunEventModel,
  FlowRunModel,
  MessageModel,
  MessageReactionModel,
  NotificationModel,
  PipelineModel,
  PipelineStageModel,
  TagModel,
} from '../models';

/**
 * Invariant #3 guard: fail loudly if a caller passes a blank/missing accountId.
 */
export function assertAccountId(accountId: string): string {
  if (!accountId || typeof accountId !== 'string' || accountId.trim().length === 0) {
    throw new Error('accountId is required for tenant-scoped repository operations');
  }
  return accountId;
}

function runInSession<T>(
  session: ClientSession | undefined,
  fn: (s: ClientSession) => Promise<T>,
): Promise<T> {
  if (session) return fn(session);
  return withTransaction(fn);
}

/**
 * Delete a contact while mirroring SQL ON DELETE rules:
 * - CASCADE: conversations (+ their messages, reactions, notifications), contact_notes
 * - SET NULL: deals.contactId, broadcast_recipients.contactId, automation_logs.contactId,
 *             automation_pending_executions.contactId, flow_runs.contactId, notifications.contactId
 */
export async function deleteContactWithIntegrity(
  accountId: string,
  contactId: string,
  existingSession?: ClientSession,
): Promise<boolean> {
  assertAccountId(accountId);
  return runInSession(existingSession, async (session) => {
    const contact = await ContactModel.findOneAndDelete(
      { _id: contactId, accountId },
      { session },
    );
    if (!contact) return false;

    const convs = await ConversationModel.find({ accountId, contactId })
      .select('_id')
      .session(session)
      .lean();
    const convIds = convs.map((c) => c._id);

    if (convIds.length > 0) {
      await MessageReactionModel.deleteMany(
        { accountId, conversationId: { $in: convIds } },
        { session },
      );
      await MessageModel.deleteMany(
        { accountId, conversationId: { $in: convIds } },
        { session },
      );
      await NotificationModel.deleteMany(
        { accountId, conversationId: { $in: convIds } },
        { session },
      );
      await AiUsageLogModel.updateMany(
        { accountId, conversationId: { $in: convIds } },
        { $set: { conversationId: null } },
        { session },
      );
      await FlowRunModel.updateMany(
        { accountId, conversationId: { $in: convIds } },
        { $set: { conversationId: null } },
        { session },
      );
      await ConversationModel.deleteMany({ accountId, _id: { $in: convIds } }, { session });
    }

    await ContactNoteModel.deleteMany({ accountId, contactId }, { session });

    // ON DELETE SET NULL references
    await Promise.all([
      DealModel.updateMany({ accountId, contactId }, { $set: { contactId: null } }, { session }),
      BroadcastRecipientModel.updateMany(
        { accountId, contactId },
        { $set: { contactId: null } },
        { session },
      ),
      AutomationLogModel.updateMany(
        { accountId, contactId },
        { $set: { contactId: null } },
        { session },
      ),
      AutomationPendingExecutionModel.updateMany(
        { accountId, contactId },
        { $set: { contactId: null } },
        { session },
      ),
      FlowRunModel.updateMany({ accountId, contactId }, { $set: { contactId: null } }, { session }),
      NotificationModel.updateMany(
        { accountId, contactId },
        { $set: { contactId: null } },
        { session },
      ),
    ]);

    return true;
  });
}

/**
 * Delete a tag and pull it from every contact in the same account (mirrors contact_tags CASCADE).
 */
export async function deleteTagWithIntegrity(
  accountId: string,
  tagId: string,
  existingSession?: ClientSession,
): Promise<boolean> {
  assertAccountId(accountId);
  return runInSession(existingSession, async (session) => {
    const deleted = await TagModel.findOneAndDelete({ _id: tagId, accountId }, { session });
    if (!deleted) return false;
    await ContactModel.updateMany({ accountId, tagIds: tagId }, { $pull: { tagIds: tagId } }, { session });
    return true;
  });
}

/**
 * Delete a custom field and unset its key from contacts.customValues (mirrors contact_custom_values CASCADE).
 */
export async function deleteCustomFieldWithIntegrity(
  accountId: string,
  fieldId: string,
  existingSession?: ClientSession,
): Promise<boolean> {
  assertAccountId(accountId);
  return runInSession(existingSession, async (session) => {
    const deleted = await CustomFieldModel.findOneAndDelete(
      { _id: fieldId, accountId },
      { session },
    );
    if (!deleted) return false;
    await ContactModel.updateMany(
      { accountId, [`customValues.${fieldId}`]: { $exists: true } },
      { $unset: { [`customValues.${fieldId}`]: '' } },
      { session },
    );
    return true;
  });
}

/**
 * Delete a pipeline and cascade to its stages and deals.
 */
export async function deletePipelineWithIntegrity(
  accountId: string,
  pipelineId: string,
  existingSession?: ClientSession,
): Promise<boolean> {
  assertAccountId(accountId);
  return runInSession(existingSession, async (session) => {
    const deleted = await PipelineModel.findOneAndDelete(
      { _id: pipelineId, accountId },
      { session },
    );
    if (!deleted) return false;
    await PipelineStageModel.deleteMany({ accountId, pipelineId }, { session });
    await DealModel.deleteMany({ accountId, pipelineId }, { session });
    return true;
  });
}

/**
 * Delete a broadcast and cascade to broadcast_recipients.
 */
export async function deleteBroadcastWithIntegrity(
  accountId: string,
  broadcastId: string,
  existingSession?: ClientSession,
): Promise<boolean> {
  assertAccountId(accountId);
  return runInSession(existingSession, async (session) => {
    const deleted = await BroadcastModel.findOneAndDelete(
      { _id: broadcastId, accountId },
      { session },
    );
    if (!deleted) return false;
    await BroadcastRecipientModel.deleteMany({ accountId, broadcastId }, { session });
    return true;
  });
}

/**
 * Delete an automation and cascade to automation_logs and automation_pending_executions.
 */
export async function deleteAutomationWithIntegrity(
  accountId: string,
  automationId: string,
  existingSession?: ClientSession,
): Promise<boolean> {
  assertAccountId(accountId);
  return runInSession(existingSession, async (session) => {
    const deleted = await AutomationModel.findOneAndDelete(
      { _id: automationId, accountId },
      { session },
    );
    if (!deleted) return false;
    await AutomationLogModel.deleteMany({ accountId, automationId }, { session });
    await AutomationPendingExecutionModel.deleteMany({ accountId, automationId }, { session });
    return true;
  });
}

/**
 * Delete a flow and cascade to flow_runs and flow_run_events.
 */
export async function deleteFlowWithIntegrity(
  accountId: string,
  flowId: string,
  existingSession?: ClientSession,
): Promise<boolean> {
  assertAccountId(accountId);
  return runInSession(existingSession, async (session) => {
    const deleted = await FlowModel.findOneAndDelete({ _id: flowId, accountId }, { session });
    if (!deleted) return false;
    const runs = await FlowRunModel.find({ accountId, flowId })
      .select('_id')
      .session(session)
      .lean();
    const runIds = runs.map((r) => r._id);
    if (runIds.length > 0) {
      await FlowRunEventModel.deleteMany({ accountId, flowRunId: { $in: runIds } }, { session });
      await FlowRunModel.deleteMany({ accountId, _id: { $in: runIds } }, { session });
    }
    return true;
  });
}

/**
 * Delete a knowledge document and cascade to its chunks.
 */
export async function deleteKnowledgeDocumentWithIntegrity(
  accountId: string,
  documentId: string,
  existingSession?: ClientSession,
): Promise<boolean> {
  assertAccountId(accountId);
  return runInSession(existingSession, async (session) => {
    const deleted = await AiKnowledgeDocumentModel.findOneAndDelete(
      { _id: documentId, accountId },
      { session },
    );
    if (!deleted) return false;
    await AiKnowledgeChunkModel.deleteMany({ accountId, documentId }, { session });
    return true;
  });
}

/**
 * Delete a message while cascading reactions and setting replyToMessageId / lastPromptMessageId to null.
 */
export async function deleteMessageWithIntegrity(
  accountId: string,
  messageId: string,
  existingSession?: ClientSession,
): Promise<boolean> {
  assertAccountId(accountId);
  return runInSession(existingSession, async (session) => {
    const deleted = await MessageModel.findOneAndDelete({ _id: messageId, accountId }, { session });
    if (!deleted) return false;
    await MessageReactionModel.deleteMany({ accountId, messageId }, { session });
    await MessageModel.updateMany(
      { accountId, replyToMessageId: messageId },
      { $set: { replyToMessageId: null } },
      { session },
    );
    await FlowRunModel.updateMany(
      { accountId, lastPromptMessageId: messageId },
      { $set: { lastPromptMessageId: null } },
      { session },
    );
    return true;
  });
}
