import { connectDb } from '../mongoose';
import { isMongoDuplicateKeyError, newUuid } from '../schema-helpers';
import {
  MessageTemplateModel,
  WhatsappConfigModel,
  type IMessageTemplate,
  type IWhatsappConfig,
  type TemplateCategory,
  type TemplateHeaderType,
  type TemplateQualityScore,
  type TemplateStatus,
  type WhatsappStatus,
} from '../models';
import { AccountConflictError } from './account-errors';
import { assertAccountId } from './integrity';

export type { TemplateStatus } from '../models';

export interface WhatsappConfigDto {
  id: string;
  account_id: string;
  user_id: string;
  phone_number_id: string;
  waba_id: string | null;
  access_token: string;
  verify_token: string | null;
  status: WhatsappStatus;
  connected_at: string | null;
  registered_at: string | null;
  subscribed_apps_at: string | null;
  last_registration_error: string | null;
  mirror_inbound_media: boolean;
  app_secret_binding: string | null;
  created_at: string;
  updated_at: string;
}

export function toWhatsappConfigDto(doc: IWhatsappConfig): WhatsappConfigDto {
  return {
    id: doc._id,
    account_id: doc.accountId,
    user_id: doc.userId,
    phone_number_id: doc.phoneNumberId,
    waba_id: doc.wabaId ?? null,
    access_token: doc.accessToken,
    verify_token: doc.verifyToken ?? null,
    status: doc.status,
    connected_at: doc.connectedAt ? doc.connectedAt.toISOString() : null,
    registered_at: doc.registeredAt ? doc.registeredAt.toISOString() : null,
    subscribed_apps_at: doc.subscribedAppsAt ? doc.subscribedAppsAt.toISOString() : null,
    last_registration_error: doc.lastRegistrationError ?? null,
    mirror_inbound_media: doc.mirrorInboundMedia,
    app_secret_binding: doc.appSecretBinding ?? null,
    created_at: doc.createdAt.toISOString(),
    updated_at: doc.updatedAt.toISOString(),
  };
}

export interface MessageTemplateDto {
  id: string;
  account_id: string;
  user_id: string;
  name: string;
  category: TemplateCategory;
  language: string;
  header_type: TemplateHeaderType | null;
  header_content: string | null;
  header_handle: string | null;
  header_media_url: string | null;
  body_text: string;
  footer_text: string | null;
  buttons: unknown[] | null;
  sample_values: unknown;
  status: TemplateStatus;
  meta_template_id: string | null;
  rejection_reason: string | null;
  quality_score: TemplateQualityScore | null;
  submission_error: string | null;
  last_submitted_at: string | null;
  created_at: string;
  updated_at: string;
}

export function toMessageTemplateDto(doc: IMessageTemplate): MessageTemplateDto {
  return {
    id: doc._id,
    account_id: doc.accountId,
    user_id: doc.userId,
    name: doc.name,
    category: doc.category,
    language: doc.language,
    header_type: doc.headerType ?? null,
    header_content: doc.headerContent ?? null,
    header_handle: doc.headerHandle ?? null,
    header_media_url: doc.headerMediaUrl ?? null,
    body_text: doc.bodyText,
    footer_text: doc.footerText ?? null,
    buttons: doc.buttons ?? null,
    sample_values: doc.sampleValues ?? null,
    status: doc.status,
    meta_template_id: doc.metaTemplateId ?? null,
    rejection_reason: doc.rejectionReason ?? null,
    quality_score: doc.qualityScore ?? null,
    submission_error: doc.submissionError ?? null,
    last_submitted_at: doc.lastSubmittedAt ? doc.lastSubmittedAt.toISOString() : null,
    created_at: doc.createdAt.toISOString(),
    updated_at: doc.updatedAt.toISOString(),
  };
}

// --- whatsapp_configs ---
export async function getWhatsappConfig(accountId: string): Promise<WhatsappConfigDto | null> {
  assertAccountId(accountId);
  await connectDb();
  const doc = await WhatsappConfigModel.findOne({ accountId }).lean();
  return doc ? toWhatsappConfigDto(doc) : null;
}

/**
 * Named exception to Invariant #3: inbound Meta webhook lookup by globally-unique `phone_number_id`
 * before the receiving account is known.
 */
export async function findWhatsappConfigByPhoneNumberId(
  phoneNumberId: string,
): Promise<WhatsappConfigDto | null> {
  await connectDb();
  const doc = await WhatsappConfigModel.findOne({ phoneNumberId }).lean();
  return doc ? toWhatsappConfigDto(doc) : null;
}

/**
 * Named exception to Invariant #3: checks whether a `phone_number_id` is already claimed by
 * a different account (replaces cross-account service-role check in /api/whatsapp/config).
 */
export async function findPhoneNumberIdClaimedByOtherAccount(
  phoneNumberId: string,
  callerAccountId: string,
): Promise<boolean> {
  await connectDb();
  const existing = await WhatsappConfigModel.exists({
    phoneNumberId,
    accountId: { $ne: callerAccountId },
  });
  return Boolean(existing);
}

export async function upsertWhatsappConfig(
  accountId: string,
  userId: string,
  input: {
    phoneNumberId: string;
    wabaId?: string | null;
    accessToken: string;
    verifyToken?: string | null;
    status?: WhatsappStatus;
    connectedAt?: Date | null;
    registeredAt?: Date | null;
    subscribedAppsAt?: Date | null;
    lastRegistrationError?: string | null;
    mirrorInboundMedia?: boolean;
    appSecretBinding?: string | null;
  },
): Promise<WhatsappConfigDto> {
  assertAccountId(accountId);
  await connectDb();

  const claimed = await findPhoneNumberIdClaimedByOtherAccount(input.phoneNumberId, accountId);
  if (claimed) {
    throw new AccountConflictError('This WhatsApp phone number ID is already linked to another account');
  }

  try {
    const doc = await WhatsappConfigModel.findOneAndUpdate(
      { accountId },
      {
        $set: {
          phoneNumberId: input.phoneNumberId,
          wabaId: input.wabaId ?? null,
          accessToken: input.accessToken,
          ...(input.verifyToken !== undefined ? { verifyToken: input.verifyToken } : {}),
          ...(input.status !== undefined ? { status: input.status } : {}),
          ...(input.connectedAt !== undefined ? { connectedAt: input.connectedAt } : {}),
          ...(input.registeredAt !== undefined ? { registeredAt: input.registeredAt } : {}),
          ...(input.subscribedAppsAt !== undefined
            ? { subscribedAppsAt: input.subscribedAppsAt }
            : {}),
          ...(input.lastRegistrationError !== undefined
            ? { lastRegistrationError: input.lastRegistrationError }
            : {}),
          ...(input.mirrorInboundMedia !== undefined
            ? { mirrorInboundMedia: input.mirrorInboundMedia }
            : {}),
          ...(input.appSecretBinding !== undefined
            ? { appSecretBinding: input.appSecretBinding }
            : {}),
        },
        $setOnInsert: {
          _id: newUuid(),
          accountId,
          userId,
        },
      },
      { upsert: true, returnDocument: 'after', runValidators: true },
    ).lean();
    return toWhatsappConfigDto(doc!);
  } catch (err) {
    if (isMongoDuplicateKeyError(err)) {
      throw new AccountConflictError('This WhatsApp phone number ID is already linked to another account');
    }
    throw err;
  }
}

export async function deleteWhatsappConfig(accountId: string): Promise<boolean> {
  assertAccountId(accountId);
  await connectDb();
  const res = await WhatsappConfigModel.deleteOne({ accountId });
  return res.deletedCount === 1;
}

/**
 * Named exception to Invariant #3: Meta webhook GET verification scans configs
 * to match hub.verify_token before accountId is known.
 */
export async function listAllWhatsappConfigsForVerify(): Promise<
  Array<{ id: string; account_id: string; verify_token: string | null }>
> {
  await connectDb();
  const rows = await WhatsappConfigModel.find({})
    .select('_id accountId verifyToken')
    .lean();
  return rows.map((r) => ({
    id: r._id,
    account_id: r.accountId,
    verify_token: r.verifyToken ?? null,
  }));
}

/**
 * Named exception to Invariant #3: Meta template webhook lookup by WABA ID
 * before accountId is established (further verified by app-secret binding).
 */
export async function findWhatsappConfigsByWabaId(
  wabaId: string,
): Promise<WhatsappConfigDto[]> {
  await connectDb();
  const rows = await WhatsappConfigModel.find({ wabaId }).lean();
  return rows.map(toWhatsappConfigDto);
}

/**
 * Named exception to Invariant #3: Meta webhook phone_number_id lookup returning
 * all matching rows so duplicates are surfaced loudly.
 */
export async function findWhatsappConfigsByPhoneNumberId(
  phoneNumberId: string,
): Promise<WhatsappConfigDto[]> {
  await connectDb();
  const rows = await WhatsappConfigModel.find({ phoneNumberId }).lean();
  return rows.map(toWhatsappConfigDto);
}

export async function markWhatsappConfigRegisteredFromInbound(
  accountId: string,
  configId: string,
  receivedAt: Date = new Date(),
): Promise<void> {
  assertAccountId(accountId);
  await connectDb();
  await WhatsappConfigModel.updateOne(
    { _id: configId, accountId, registeredAt: null },
    {
      $set: {
        registeredAt: receivedAt,
        status: 'connected',
        lastRegistrationError: null,
      },
    },
  );
}

export async function saveWhatsappAppSecretBinding(
  accountId: string,
  configId: string,
  binding: string,
): Promise<void> {
  assertAccountId(accountId);
  await connectDb();
  await WhatsappConfigModel.updateOne(
    { _id: configId, accountId },
    { $set: { appSecretBinding: binding } },
  );
}

export async function upgradeWhatsappVerifyToken(
  accountId: string,
  configId: string,
  encryptedToken: string,
): Promise<void> {
  assertAccountId(accountId);
  await connectDb();
  await WhatsappConfigModel.updateOne(
    { _id: configId, accountId },
    { $set: { verifyToken: encryptedToken } },
  );
}

// --- message_templates ---
export async function listMessageTemplates(
  accountId: string,
  status?: TemplateStatus,
): Promise<MessageTemplateDto[]> {
  assertAccountId(accountId);
  await connectDb();
  const filter: Record<string, unknown> = { accountId };
  if (status) filter.status = status;
  const rows = await MessageTemplateModel.find(filter).sort({ createdAt: -1 }).lean();
  return rows.map(toMessageTemplateDto);
}

export async function listMessageTemplatesByName(
  accountId: string,
  name: string,
): Promise<MessageTemplateDto[]> {
  assertAccountId(accountId);
  await connectDb();
  const rows = await MessageTemplateModel.find({ accountId, name })
    .sort({ language: 1 })
    .lean();
  return rows.map(toMessageTemplateDto);
}

export async function getMessageTemplateById(
  accountId: string,
  templateId: string,
): Promise<MessageTemplateDto | null> {
  assertAccountId(accountId);
  await connectDb();
  const doc = await MessageTemplateModel.findOne({ _id: templateId, accountId }).lean();
  return doc ? toMessageTemplateDto(doc) : null;
}

export async function findMessageTemplateByNameLanguage(
  accountId: string,
  name: string,
  language: string,
): Promise<MessageTemplateDto | null> {
  assertAccountId(accountId);
  await connectDb();
  const doc = await MessageTemplateModel.findOne({ accountId, name, language }).lean();
  return doc ? toMessageTemplateDto(doc) : null;
}

/**
 * Named exception to Invariant #3: template webhook lookup by Meta's `meta_template_id`.
 */
export async function findMessageTemplateByMetaId(
  metaTemplateId: string,
): Promise<MessageTemplateDto | null> {
  await connectDb();
  const doc = await MessageTemplateModel.findOne({ metaTemplateId }).lean();
  return doc ? toMessageTemplateDto(doc) : null;
}

export async function findMessageTemplateByAccountAndMetaId(
  accountId: string,
  metaTemplateId: string,
): Promise<MessageTemplateDto | null> {
  assertAccountId(accountId);
  await connectDb();
  const doc = await MessageTemplateModel.findOne({ accountId, metaTemplateId }).lean();
  return doc ? toMessageTemplateDto(doc) : null;
}

export async function createMessageTemplate(
  accountId: string,
  userId: string,
  input: {
    name: string;
    category?: TemplateCategory;
    language?: string;
    headerType?: TemplateHeaderType | null;
    headerContent?: string | null;
    headerHandle?: string | null;
    headerMediaUrl?: string | null;
    bodyText: string;
    footerText?: string | null;
    buttons?: unknown[] | null;
    sampleValues?: unknown;
    status?: TemplateStatus;
    metaTemplateId?: string | null;
    rejectionReason?: string | null;
    qualityScore?: TemplateQualityScore | null;
    submissionError?: string | null;
    lastSubmittedAt?: Date | null;
  },
): Promise<MessageTemplateDto> {
  assertAccountId(accountId);
  await connectDb();
  try {
    const doc = await MessageTemplateModel.create({
      _id: newUuid(),
      accountId,
      userId,
      name: input.name,
      category: input.category ?? 'Marketing',
      language: input.language ?? 'en_US',
      headerType: input.headerType ?? null,
      headerContent: input.headerContent ?? null,
      headerHandle: input.headerHandle ?? null,
      headerMediaUrl: input.headerMediaUrl ?? null,
      bodyText: input.bodyText,
      footerText: input.footerText ?? null,
      buttons: input.buttons ?? null,
      sampleValues: input.sampleValues ?? null,
      status: input.status ?? 'DRAFT',
      metaTemplateId: input.metaTemplateId ?? null,
      rejectionReason: input.rejectionReason ?? null,
      qualityScore: input.qualityScore ?? null,
      submissionError: input.submissionError ?? null,
      lastSubmittedAt: input.lastSubmittedAt ?? null,
    });
    return toMessageTemplateDto(doc);
  } catch (err) {
    if (isMongoDuplicateKeyError(err)) {
      throw new AccountConflictError('A template with this name and language already exists');
    }
    throw err;
  }
}

export async function updateMessageTemplate(
  accountId: string,
  templateId: string,
  patch: Partial<{
    category: TemplateCategory;
    headerType: TemplateHeaderType | null;
    headerContent: string | null;
    headerHandle: string | null;
    headerMediaUrl: string | null;
    bodyText: string;
    footerText: string | null;
    buttons: unknown[] | null;
    sampleValues: unknown;
    status: TemplateStatus;
    metaTemplateId: string | null;
    rejectionReason: string | null;
    qualityScore: TemplateQualityScore | null;
    submissionError: string | null;
    lastSubmittedAt: Date | null;
  }>,
): Promise<MessageTemplateDto | null> {
  assertAccountId(accountId);
  await connectDb();
  const updated = await MessageTemplateModel.findOneAndUpdate(
    { _id: templateId, accountId },
    { $set: patch },
    { returnDocument: 'after', runValidators: true },
  ).lean();
  return updated ? toMessageTemplateDto(updated) : null;
}

export async function deleteMessageTemplate(
  accountId: string,
  templateId: string,
): Promise<boolean> {
  assertAccountId(accountId);
  await connectDb();
  const res = await MessageTemplateModel.deleteOne({ _id: templateId, accountId });
  return res.deletedCount === 1;
}
