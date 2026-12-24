import { normalizePhone, phoneVariants } from '@/lib/whatsapp/phone-utils';
import { connectDb } from '../mongoose';
import { isMongoDuplicateKeyError, newUuid } from '../schema-helpers';
import {
  ContactModel,
  ContactNoteModel,
  CustomFieldModel,
  TagModel,
  type IContact,
  type IContactNote,
  type ICustomField,
  type ITag,
} from '../models';
import {
  AccountConflictError,
  AccountNotFoundError,
  AccountValidationError,
} from './account-errors';
import {
  assertAccountId,
  deleteContactWithIntegrity,
  deleteCustomFieldWithIntegrity,
  deleteTagWithIntegrity,
} from './integrity';

/** Escape user-supplied text before constructing a MongoDB $regex filter. */
export function escapeRegex(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

export interface ContactDto {
  id: string;
  account_id: string;
  user_id: string;
  phone: string;
  phone_normalized: string;
  wa_user_id: string | null;
  wa_parent_user_id: string | null;
  wa_username: string | null;
  name: string | null;
  email: string | null;
  company: string | null;
  avatar_url: string | null;
  referral_source: Record<string, unknown> | null;
  referral_received_at: string | null;
  tag_ids: string[];
  custom_values: Record<string, string | null>;
  created_at: string;
  updated_at: string;
}

export function toContactDto(doc: IContact): ContactDto {
  return {
    id: doc._id,
    account_id: doc.accountId,
    user_id: doc.userId,
    phone: doc.phone,
    phone_normalized: doc.phoneNormalized,
    wa_user_id: doc.waUserId ?? null,
    wa_parent_user_id: doc.waParentUserId ?? null,
    wa_username: doc.waUsername ?? null,
    name: doc.name ?? null,
    email: doc.email ?? null,
    company: doc.company ?? null,
    avatar_url: doc.avatarUrl ?? null,
    referral_source: doc.referralSource ?? null,
    referral_received_at: doc.referralReceivedAt ? doc.referralReceivedAt.toISOString() : null,
    tag_ids: doc.tagIds ?? [],
    custom_values: doc.customValues ?? {},
    created_at: doc.createdAt.toISOString(),
    updated_at: doc.updatedAt.toISOString(),
  };
}

export interface TagDto {
  id: string;
  account_id: string;
  user_id: string;
  name: string;
  color: string;
  created_at: string;
}

export function toTagDto(doc: ITag): TagDto {
  return {
    id: doc._id,
    account_id: doc.accountId,
    user_id: doc.userId,
    name: doc.name,
    color: doc.color,
    created_at: doc.createdAt.toISOString(),
  };
}

export interface CustomFieldDto {
  id: string;
  account_id: string;
  user_id: string;
  field_name: string;
  field_type: string;
  field_options: unknown;
  created_at: string;
}

export function toCustomFieldDto(doc: ICustomField): CustomFieldDto {
  return {
    id: doc._id,
    account_id: doc.accountId,
    user_id: doc.userId,
    field_name: doc.fieldName,
    field_type: doc.fieldType,
    field_options: doc.fieldOptions ?? null,
    created_at: doc.createdAt.toISOString(),
  };
}

export interface ContactNoteDto {
  id: string;
  account_id: string;
  contact_id: string;
  user_id: string;
  note_text: string;
  created_at: string;
}

export function toContactNoteDto(doc: IContactNote): ContactNoteDto {
  return {
    id: doc._id,
    account_id: doc.accountId,
    contact_id: doc.contactId,
    user_id: doc.userId,
    note_text: doc.noteText,
    created_at: doc.createdAt.toISOString(),
  };
}

export interface ListContactsOptions {
  tagIds?: string[];
  search?: string;
  phoneCountryPrefix?: string;
  limit?: number;
  offset?: number;
}

/**
 * Replaces public.filter_contacts_by_tags (migrations 025 / 062).
 * Uses `$all` on embedded `contacts.tagIds` and safely escapes user regex input.
 */
export async function listContacts(
  accountId: string,
  opts: ListContactsOptions = {},
): Promise<{ contacts: ContactDto[]; total: number }> {
  assertAccountId(accountId);
  await connectDb();

  const filter: Record<string, unknown> = { accountId };

  if (opts.tagIds && opts.tagIds.length > 0) {
    filter.tagIds = { $all: opts.tagIds };
  }

  if (opts.phoneCountryPrefix && opts.phoneCountryPrefix.trim().length > 0) {
    const digits = normalizePhone(opts.phoneCountryPrefix);
    if (digits) {
      filter.phoneNormalized = { $regex: `^${escapeRegex(digits)}` };
    }
  }

  if (opts.search && opts.search.trim().length > 0) {
    const escaped = escapeRegex(opts.search.trim());
    const re = { $regex: escaped, $options: 'i' };
    const digits = normalizePhone(opts.search.trim());
    filter.$or = [
      { name: re },
      { phone: re },
      ...(digits ? [{ phoneNormalized: { $regex: escapeRegex(digits) } }] : []),
      { email: re },
      { company: re },
      { waUsername: re },
    ];
  }

  const limit = Math.min(Math.max(opts.limit ?? 25, 1), 200);
  const offset = Math.max(opts.offset ?? 0, 0);

  const [rows, total] = await Promise.all([
    ContactModel.find(filter)
      .sort({ createdAt: -1 })
      .skip(offset)
      .limit(limit)
      .lean(),
    ContactModel.countDocuments(filter),
  ]);

  return { contacts: rows.map(toContactDto), total };
}

export async function getContactById(
  accountId: string,
  contactId: string,
): Promise<ContactDto | null> {
  assertAccountId(accountId);
  await connectDb();
  const doc = await ContactModel.findOne({ _id: contactId, accountId }).lean();
  return doc ? toContactDto(doc) : null;
}

export async function findContactByPhone(
  accountId: string,
  phone: string,
): Promise<ContactDto | null> {
  assertAccountId(accountId);
  const normalized = normalizePhone(phone);
  if (!normalized) return null;
  await connectDb();
  const variants = phoneVariants(normalized);
  const docs = await ContactModel.find({
    accountId,
    phoneNormalized: { $in: variants },
  }).lean();
  if (docs.length === 0) return null;
  const exact = docs.find((d) => d.phoneNormalized === normalized);
  return toContactDto(exact ?? docs[0]);
}

export async function findContactByWaUserId(
  accountId: string,
  waUserId: string,
): Promise<ContactDto | null> {
  assertAccountId(accountId);
  await connectDb();
  const doc = await ContactModel.findOne({ accountId, waUserId }).lean();
  return doc ? toContactDto(doc) : null;
}

export interface CreateContactInput {
  phone?: string;
  waUserId?: string | null;
  waParentUserId?: string | null;
  waUsername?: string | null;
  name?: string | null;
  email?: string | null;
  company?: string | null;
  avatarUrl?: string | null;
  referralSource?: Record<string, unknown> | null;
  referralReceivedAt?: Date | null;
  tagIds?: string[];
  customValues?: Record<string, string | null>;
}

export async function createContact(
  accountId: string,
  userId: string,
  input: CreateContactInput,
): Promise<ContactDto> {
  assertAccountId(accountId);
  await connectDb();

  const tagIds = input.tagIds ? [...new Set(input.tagIds)] : [];
  if (tagIds.length > 0) {
    const found = await TagModel.countDocuments({ accountId, _id: { $in: tagIds } });
    if (found !== tagIds.length) {
      throw new AccountValidationError('One or more tag IDs do not belong to this account');
    }
  }

  const customValues = input.customValues ?? {};
  const fieldIds = Object.keys(customValues);
  if (fieldIds.length > 0) {
    const found = await CustomFieldModel.countDocuments({ accountId, _id: { $in: fieldIds } });
    if (found !== fieldIds.length) {
      throw new AccountValidationError('One or more custom field IDs do not belong to this account');
    }
  }

  try {
    const doc = await ContactModel.create({
      _id: newUuid(),
      accountId,
      userId,
      phone: input.phone ?? '',
      waUserId: input.waUserId ?? null,
      waParentUserId: input.waParentUserId ?? null,
      waUsername: input.waUsername ?? null,
      name: input.name ?? null,
      email: input.email ?? null,
      company: input.company ?? null,
      avatarUrl: input.avatarUrl ?? null,
      referralSource: input.referralSource ?? null,
      referralReceivedAt: input.referralReceivedAt ?? null,
      tagIds,
      customValues,
    });
    return toContactDto(doc);
  } catch (err) {
    if (isMongoDuplicateKeyError(err)) {
      throw new AccountConflictError('A contact with this phone number or WhatsApp ID already exists');
    }
    throw err;
  }
}

export interface UpdateContactInput {
  phone?: string;
  name?: string | null;
  email?: string | null;
  company?: string | null;
  avatarUrl?: string | null;
  waUsername?: string | null;
  waParentUserId?: string | null;
  referralSource?: Record<string, unknown> | null;
  referralReceivedAt?: Date | null;
}

/** Explicit allow-list update — cannot mutate accountId, userId, or _id. */
export async function updateContact(
  accountId: string,
  contactId: string,
  patch: UpdateContactInput,
): Promise<ContactDto | null> {
  assertAccountId(accountId);
  await connectDb();

  const set: Record<string, unknown> = {};
  if (patch.phone !== undefined) {
    set.phone = patch.phone;
    set.phoneNormalized = normalizePhone(patch.phone);
  }
  if (patch.name !== undefined) set.name = patch.name;
  if (patch.email !== undefined) set.email = patch.email;
  if (patch.company !== undefined) set.company = patch.company;
  if (patch.avatarUrl !== undefined) set.avatarUrl = patch.avatarUrl;
  if (patch.waUsername !== undefined) set.waUsername = patch.waUsername;
  if (patch.waParentUserId !== undefined) set.waParentUserId = patch.waParentUserId;
  if (patch.referralSource !== undefined) set.referralSource = patch.referralSource;
  if (patch.referralReceivedAt !== undefined) set.referralReceivedAt = patch.referralReceivedAt;

  try {
    const updated = await ContactModel.findOneAndUpdate(
      { _id: contactId, accountId },
      { $set: set },
      { returnDocument: 'after', runValidators: true },
    ).lean();
    return updated ? toContactDto(updated) : null;
  } catch (err) {
    if (isMongoDuplicateKeyError(err)) {
      throw new AccountConflictError('A contact with this phone number already exists');
    }
    throw err;
  }
}

export async function deleteContact(accountId: string, contactId: string): Promise<boolean> {
  assertAccountId(accountId);
  await connectDb();
  return deleteContactWithIntegrity(accountId, contactId);
}

/**
 * Concurrency-safe tag attach on embedded `contacts.tagIds`.
 * Returns `added: true` only for the winning caller when racing duplicates arrive.
 */
export async function addContactTagAtomic(
  accountId: string,
  contactId: string,
  tagId: string,
): Promise<{ added: boolean }> {
  assertAccountId(accountId);
  await connectDb();

  const [contactExists, tagExists] = await Promise.all([
    ContactModel.exists({ _id: contactId, accountId }),
    TagModel.exists({ _id: tagId, accountId }),
  ]);
  if (!contactExists) throw new AccountNotFoundError('Contact not found');
  if (!tagExists) throw new AccountNotFoundError('Tag not found');

  const updated = await ContactModel.findOneAndUpdate(
    { _id: contactId, accountId, tagIds: { $ne: tagId } },
    { $addToSet: { tagIds: tagId } },
    { returnDocument: 'after' },
  ).lean();

  return { added: Boolean(updated) };
}

export async function removeContactTagAtomic(
  accountId: string,
  contactId: string,
  tagId: string,
): Promise<void> {
  assertAccountId(accountId);
  await connectDb();

  const [contactExists, tagExists] = await Promise.all([
    ContactModel.exists({ _id: contactId, accountId }),
    TagModel.exists({ _id: tagId, accountId }),
  ]);
  if (!contactExists) throw new AccountNotFoundError('Contact not found');
  if (!tagExists) throw new AccountNotFoundError('Tag not found');

  await ContactModel.updateOne(
    { _id: contactId, accountId },
    { $pull: { tagIds: tagId } },
  );
}

export async function setContactCustomValues(
  accountId: string,
  contactId: string,
  values: Record<string, string | null>,
): Promise<ContactDto | null> {
  assertAccountId(accountId);
  await connectDb();

  const fieldIds = Object.keys(values);
  if (fieldIds.length > 0) {
    const count = await CustomFieldModel.countDocuments({ accountId, _id: { $in: fieldIds } });
    if (count !== fieldIds.length) {
      throw new AccountValidationError('One or more custom field IDs do not belong to this account');
    }
  }

  const set: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(values)) {
    set[`customValues.${k}`] = v;
  }

  const updated = await ContactModel.findOneAndUpdate(
    { _id: contactId, accountId },
    { $set: set },
    { returnDocument: 'after' },
  ).lean();

  return updated ? toContactDto(updated) : null;
}

// --- tags ---
export async function listTags(accountId: string): Promise<TagDto[]> {
  assertAccountId(accountId);
  await connectDb();
  const rows = await TagModel.find({ accountId }).sort({ name: 1 }).lean();
  return rows.map(toTagDto);
}

export async function createTag(
  accountId: string,
  userId: string,
  input: { name: string; color?: string },
): Promise<TagDto> {
  assertAccountId(accountId);
  await connectDb();
  const doc = await TagModel.create({
    _id: newUuid(),
    accountId,
    userId,
    name: input.name,
    color: input.color ?? '#3b82f6',
  });
  return toTagDto(doc);
}

export async function updateTag(
  accountId: string,
  tagId: string,
  patch: { name?: string; color?: string },
): Promise<TagDto | null> {
  assertAccountId(accountId);
  await connectDb();
  const set: Record<string, unknown> = {};
  if (patch.name !== undefined) set.name = patch.name;
  if (patch.color !== undefined) set.color = patch.color;
  const doc = await TagModel.findOneAndUpdate(
    { _id: tagId, accountId },
    { $set: set },
    { returnDocument: 'after', runValidators: true },
  ).lean();
  return doc ? toTagDto(doc) : null;
}

export async function deleteTag(accountId: string, tagId: string): Promise<boolean> {
  assertAccountId(accountId);
  await connectDb();
  return deleteTagWithIntegrity(accountId, tagId);
}

// --- custom_fields ---
export async function listCustomFields(accountId: string): Promise<CustomFieldDto[]> {
  assertAccountId(accountId);
  await connectDb();
  const rows = await CustomFieldModel.find({ accountId }).sort({ createdAt: 1 }).lean();
  return rows.map(toCustomFieldDto);
}

export async function createCustomField(
  accountId: string,
  userId: string,
  input: { fieldName: string; fieldType?: string; fieldOptions?: unknown },
): Promise<CustomFieldDto> {
  assertAccountId(accountId);
  await connectDb();
  const doc = await CustomFieldModel.create({
    _id: newUuid(),
    accountId,
    userId,
    fieldName: input.fieldName,
    fieldType: input.fieldType ?? 'text',
    fieldOptions: input.fieldOptions ?? null,
  });
  return toCustomFieldDto(doc);
}

export async function updateCustomField(
  accountId: string,
  fieldId: string,
  patch: { fieldName?: string; fieldType?: string; fieldOptions?: unknown },
): Promise<CustomFieldDto | null> {
  assertAccountId(accountId);
  await connectDb();
  const set: Record<string, unknown> = {};
  if (patch.fieldName !== undefined) set.fieldName = patch.fieldName;
  if (patch.fieldType !== undefined) set.fieldType = patch.fieldType;
  if (patch.fieldOptions !== undefined) set.fieldOptions = patch.fieldOptions;
  const doc = await CustomFieldModel.findOneAndUpdate(
    { _id: fieldId, accountId },
    { $set: set },
    { returnDocument: 'after', runValidators: true },
  ).lean();
  return doc ? toCustomFieldDto(doc) : null;
}

export async function deleteCustomField(accountId: string, fieldId: string): Promise<boolean> {
  assertAccountId(accountId);
  await connectDb();
  return deleteCustomFieldWithIntegrity(accountId, fieldId);
}

// --- contact_notes ---
export async function listContactNotes(
  accountId: string,
  contactId: string,
): Promise<ContactNoteDto[]> {
  assertAccountId(accountId);
  await connectDb();
  const rows = await ContactNoteModel.find({ accountId, contactId })
    .sort({ createdAt: -1 })
    .lean();
  return rows.map(toContactNoteDto);
}

export async function createContactNote(
  accountId: string,
  userId: string,
  contactId: string,
  noteText: string,
): Promise<ContactNoteDto> {
  assertAccountId(accountId);
  await connectDb();
  const exists = await ContactModel.exists({ _id: contactId, accountId });
  if (!exists) throw new AccountNotFoundError('Contact not found');
  const doc = await ContactNoteModel.create({
    _id: newUuid(),
    accountId,
    contactId,
    userId,
    noteText,
  });
  return toContactNoteDto(doc);
}

export async function deleteContactNote(
  accountId: string,
  contactId: string,
  noteId: string,
): Promise<boolean> {
  assertAccountId(accountId);
  await connectDb();
  const res = await ContactNoteModel.deleteOne({ _id: noteId, accountId, contactId });
  return res.deletedCount === 1;
}

// --- first-touch referral capture ---
export async function captureReferralSourceAtomic(
  accountId: string,
  contactId: string,
  referral: Record<string, unknown>,
  receivedAt: Date,
): Promise<boolean> {
  assertAccountId(accountId);
  await connectDb();
  const res = await ContactModel.updateOne(
    { _id: contactId, accountId, referralSource: null },
    { $set: { referralSource: referral, referralReceivedAt: receivedAt } },
  );
  return res.modifiedCount === 1;
}

// --- bulk / audience helpers ---
export async function listContactsByIds(
  accountId: string,
  ids: readonly string[],
): Promise<ContactDto[]> {
  assertAccountId(accountId);
  if (ids.length === 0) return [];
  await connectDb();
  const rows = await ContactModel.find({
    accountId,
    _id: { $in: [...ids] },
  })
    .sort({ _id: 1 })
    .lean();
  return rows.map(toContactDto);
}

export interface AudienceFilterOptions {
  tagIdsAny?: readonly string[];
  excludeTagIds?: readonly string[];
  customField?: {
    fieldId: string;
    operator: 'is' | 'is_not' | 'contains';
    value: string;
  };
  phoneCountryPrefix?: string;
}

function buildAudienceMongoFilter(
  accountId: string,
  opts: AudienceFilterOptions,
): Record<string, unknown> {
  const and: Record<string, unknown>[] = [{ accountId }];

  if (opts.tagIdsAny && opts.tagIdsAny.length > 0) {
    and.push({ tagIds: { $in: [...opts.tagIdsAny] } });
  }
  if (opts.excludeTagIds && opts.excludeTagIds.length > 0) {
    and.push({ tagIds: { $nin: [...opts.excludeTagIds] } });
  }
  if (opts.phoneCountryPrefix && opts.phoneCountryPrefix.trim().length > 0) {
    const digits = normalizePhone(opts.phoneCountryPrefix);
    if (digits) {
      and.push({ phoneNormalized: { $regex: `^${escapeRegex(digits)}` } });
    }
  }
  if (opts.customField?.fieldId) {
    const key = `customValues.${opts.customField.fieldId}`;
    const { operator, value } = opts.customField;
    if (operator === 'is') {
      and.push({ [key]: value });
    } else if (operator === 'is_not') {
      and.push({ [key]: { $exists: true, $nin: [null, value] } });
    } else {
      and.push({ [key]: { $regex: escapeRegex(value), $options: 'i' } });
    }
  }

  return and.length === 1 ? and[0] : { $and: and };
}

export async function listContactsByAudienceFilter(
  accountId: string,
  opts: AudienceFilterOptions,
): Promise<ContactDto[]> {
  assertAccountId(accountId);
  await connectDb();
  const rows = await ContactModel.find(buildAudienceMongoFilter(accountId, opts))
    .sort({ _id: 1 })
    .lean();
  return rows.map(toContactDto);
}

export async function countContactsByAudienceFilter(
  accountId: string,
  opts: AudienceFilterOptions,
): Promise<number> {
  assertAccountId(accountId);
  await connectDb();
  return ContactModel.countDocuments(buildAudienceMongoFilter(accountId, opts));
}

export async function resolveImportTagIdsRepo(
  accountId: string,
  userId: string,
  tagNames: readonly string[],
  canCreateTags: boolean,
  defaultColor = '#3b82f6',
): Promise<{ tagIdByKey: Map<string, string>; skippedNames: string[] }> {
  assertAccountId(accountId);
  await connectDb();

  const uniqueNames: string[] = [];
  const seen = new Set<string>();
  for (const raw of tagNames) {
    const name = raw.trim();
    if (!name) continue;
    const key = name.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    uniqueNames.push(name);
  }

  const tagIdByKey = new Map<string, string>();
  if (uniqueNames.length === 0) return { tagIdByKey, skippedNames: [] };

  const existing = await TagModel.find({
    accountId,
    $or: uniqueNames.map((name) => ({
      name: { $regex: `^${escapeRegex(name)}$`, $options: 'i' },
    })),
  })
    .sort({ createdAt: 1, _id: 1 })
    .lean();

  for (const tag of existing) {
    const key = tag.name.trim().toLowerCase();
    if (seen.has(key) && !tagIdByKey.has(key)) {
      tagIdByKey.set(key, tag._id);
    }
  }

  const skippedNames: string[] = [];
  const toCreate: string[] = [];
  for (const name of uniqueNames) {
    const key = name.toLowerCase();
    if (tagIdByKey.has(key)) continue;
    if (canCreateTags) toCreate.push(name);
    else skippedNames.push(name);
  }

  for (const name of toCreate) {
    const key = name.toLowerCase();
    try {
      const created = await TagModel.create({
        _id: newUuid(),
        accountId,
        userId,
        name,
        color: defaultColor,
      });
      tagIdByKey.set(key, created._id);
    } catch (err) {
      if (isMongoDuplicateKeyError(err)) {
        const winner = await TagModel.findOne({
          accountId,
          name: { $regex: `^${escapeRegex(name)}$`, $options: 'i' },
        })
          .sort({ createdAt: 1, _id: 1 })
          .lean();
        if (winner) {
          tagIdByKey.set(key, winner._id);
          continue;
        }
      }
      throw err;
    }
  }

  return { tagIdByKey, skippedNames };
}

export async function assignImportedContactTagsRepo(
  accountId: string,
  assignments: ReadonlyArray<{ contactId: string; tagNames: readonly string[] }>,
  tagIdByKey: Map<string, string>,
): Promise<number> {
  assertAccountId(accountId);
  await connectDb();

  const ops: Array<{
    updateOne: {
      filter: { _id: string; accountId: string };
      update: { $addToSet: { tagIds: { $each: string[] } } };
    };
  }> = [];
  let requested = 0;

  for (const { contactId, tagNames } of assignments) {
    const tagIds = new Set<string>();
    for (const name of tagNames) {
      const id = tagIdByKey.get(name.trim().toLowerCase());
      if (id) tagIds.add(id);
    }
    if (tagIds.size === 0) continue;
    requested += tagIds.size;
    ops.push({
      updateOne: {
        filter: { _id: contactId, accountId },
        update: { $addToSet: { tagIds: { $each: [...tagIds] } } },
      },
    });
  }

  if (ops.length === 0) return 0;
  await ContactModel.bulkWrite(ops, { ordered: false });
  return requested;
}

export async function listTagsByIds(
  accountId: string,
  ids: readonly string[],
): Promise<TagDto[]> {
  assertAccountId(accountId);
  if (ids.length === 0) return [];
  await connectDb();
  const rows = await TagModel.find({ accountId, _id: { $in: [...ids] } }).lean();
  return rows.map(toTagDto);
}

/**
 * Bulk resolve CSV audience phone rows into account-scoped contacts, inserting any
 * missing contacts idempotently (keyed on phoneNormalized).
 */
export async function resolveOrCreateCsvContacts(
  accountId: string,
  userId: string,
  csvRows: ReadonlyArray<{ phone: string; name?: string }>,
): Promise<ContactDto[]> {
  assertAccountId(accountId);
  if (csvRows.length === 0) return [];
  await connectDb();

  const uniqueByKey = new Map<string, { phone: string; name?: string }>();
  for (const row of csvRows) {
    const key = normalizePhone(row.phone);
    if (key && !uniqueByKey.has(key)) uniqueByKey.set(key, row);
  }
  const keys = [...uniqueByKey.keys()];
  if (keys.length === 0) return [];

  const existing = await ContactModel.find({
    accountId,
    phoneNormalized: { $in: keys },
  }).lean();

  const byKey = new Map<string, ContactDto>();
  for (const doc of existing) {
    if (doc.phoneNormalized) byKey.set(doc.phoneNormalized, toContactDto(doc));
  }

  const missingKeys = keys.filter((k) => !byKey.has(k));
  for (const key of missingKeys) {
    const row = uniqueByKey.get(key)!;
    try {
      const created = await ContactModel.create({
        _id: newUuid(),
        accountId,
        userId,
        phone: row.phone,
        name: row.name ?? null,
      });
      byKey.set(key, toContactDto(created));
    } catch (err) {
      if (isMongoDuplicateKeyError(err)) {
        const winner = await ContactModel.findOne({ accountId, phoneNormalized: key }).lean();
        if (winner) {
          byKey.set(key, toContactDto(winner));
          continue;
        }
      }
      throw err;
    }
  }

  return keys.map((k) => byKey.get(k)).filter((c): c is ContactDto => Boolean(c));
}
