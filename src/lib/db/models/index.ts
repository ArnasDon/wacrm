import type { Model } from 'mongoose';

import {
  AccountInvitationModel,
  AccountModel,
  MemberPresenceModel,
  ProfileModel,
} from './accounts.model';
import {
  AiConfigModel,
  AiKnowledgeChunkModel,
  AiKnowledgeDocumentModel,
  AiUsageLogModel,
} from './ai.model';
import {
  AutomationLogModel,
  AutomationModel,
  AutomationPendingExecutionModel,
} from './automations.model';
import { BroadcastModel, BroadcastRecipientModel } from './broadcasts.model';
import {
  ContactModel,
  ContactNoteModel,
  CustomFieldModel,
  TagModel,
} from './crm.model';
import { FlowModel, FlowRunEventModel, FlowRunModel } from './flows.model';
import {
  ConversationModel,
  MessageModel,
  MessageReactionModel,
  QuickReplyModel,
} from './inbox.model';
import { DealModel, PipelineModel, PipelineStageModel } from './pipelines.model';
import {
  ApiKeyModel,
  MediaAssetModel,
  NotificationModel,
  WebhookEndpointModel,
} from './platform.model';
import {
  MessageTemplateModel,
  PendingMessageStatusModel,
  WhatsappConfigModel,
} from './whatsapp.model';

export * from './accounts.model';
export * from './ai.model';
export * from './automations.model';
export * from './broadcasts.model';
export * from './crm.model';
export * from './flows.model';
export * from './inbox.model';
export * from './pipelines.model';
export * from './platform.model';
export * from './whatsapp.model';

// eslint-disable-next-line @typescript-eslint/no-explicit-any
export const ALL_MODELS: Model<any>[] = [
  AccountModel,
  ProfileModel,
  AccountInvitationModel,
  MemberPresenceModel,
  ContactModel,
  TagModel,
  CustomFieldModel,
  ContactNoteModel,
  ConversationModel,
  MessageModel,
  MessageReactionModel,
  QuickReplyModel,
  WhatsappConfigModel,
  MessageTemplateModel,
  PendingMessageStatusModel,
  PipelineModel,
  PipelineStageModel,
  DealModel,
  BroadcastModel,
  BroadcastRecipientModel,
  AutomationModel,
  AutomationLogModel,
  AutomationPendingExecutionModel,
  FlowModel,
  FlowRunModel,
  FlowRunEventModel,
  AiConfigModel,
  AiKnowledgeDocumentModel,
  AiKnowledgeChunkModel,
  AiUsageLogModel,
  ApiKeyModel,
  WebhookEndpointModel,
  NotificationModel,
  MediaAssetModel,
];
