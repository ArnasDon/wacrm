import mongoose, { Schema, type Model } from 'mongoose';
import { baseSchemaOptions, normalizePhoneDigits, uuidIdField } from '../schema-helpers';

const MAX_REFERRAL_SOURCE_BYTES = 16384;

function isValidReferralSource(v: unknown): boolean {
  if (v === null || v === undefined) return true;
  if (typeof v !== 'object' || Array.isArray(v)) return false;
  return Buffer.byteLength(JSON.stringify(v), 'utf8') <= MAX_REFERRAL_SOURCE_BYTES;
}

// --- contacts (embeds contact_tags -> tagIds[] and contact_custom_values -> customValues{}) ---
export interface IContact {
  _id: string;
  accountId: string;
  userId: string;
  phone: string;
  phoneNormalized: string;
  waUserId: string | null;
  waParentUserId: string | null;
  waUsername: string | null;
  name: string | null;
  email: string | null;
  company: string | null;
  avatarUrl: string | null;
  referralSource: Record<string, unknown> | null;
  referralReceivedAt: Date | null;
  tagIds: string[];
  customValues: Record<string, string | null>;
  createdAt: Date;
  updatedAt: Date;
}

const ContactSchema = new Schema<IContact>(
  {
    _id: uuidIdField(),
    accountId: { type: String, required: true },
    userId: { type: String, required: true },
    phone: {
      type: String,
      default: '',
      validate: {
        validator: (v: unknown) => typeof v === 'string',
        message: 'phone must be a string (empty string allowed for BSUID-only contacts)',
      },
    },
    phoneNormalized: { type: String, default: '' },
    waUserId: { type: String, default: null },
    waParentUserId: { type: String, default: null },
    waUsername: { type: String, default: null },
    name: { type: String, default: null },
    email: { type: String, default: null },
    company: { type: String, default: null },
    avatarUrl: { type: String, default: null },
    referralSource: {
      type: Schema.Types.Mixed,
      default: null,
      validate: {
        validator: isValidReferralSource,
        message: 'referralSource must be a JSON object <= 16384 bytes',
      },
    },
    referralReceivedAt: { type: Date, default: null },
    tagIds: { type: [String], required: true, default: [] },
    customValues: { type: Schema.Types.Mixed, required: true, default: {} },
  },
  { ...baseSchemaOptions(true), collection: 'contacts' },
);

ContactSchema.pre('validate', function () {
  this.phoneNormalized = normalizePhoneDigits(this.phone ?? '');
});

ContactSchema.index({ accountId: 1 }, { name: 'idx_contacts_account' });
ContactSchema.index({ userId: 1 }, { name: 'idx_contacts_user_id' });
ContactSchema.index({ phone: 1 }, { name: 'idx_contacts_phone' });
ContactSchema.index({ accountId: 1, tagIds: 1 }, { name: 'idx_contacts_account_tag_ids' });
ContactSchema.index(
  { accountId: 1, phoneNormalized: 1 },
  {
    unique: true,
    name: 'idx_contacts_account_phone_normalized',
    partialFilterExpression: { phoneNormalized: { $type: 'string', $gt: '' } },
  },
);
ContactSchema.index(
  { accountId: 1, waUserId: 1 },
  {
    unique: true,
    name: 'idx_contacts_account_wa_user_id',
    partialFilterExpression: { waUserId: { $type: 'string' } },
  },
);
ContactSchema.index(
  { accountId: 1, referralReceivedAt: 1 },
  {
    name: 'idx_contacts_account_referral_received',
    partialFilterExpression: { referralSource: { $type: 'object' } },
  },
);

// --- tags ---
export interface ITag {
  _id: string;
  accountId: string;
  userId: string;
  name: string;
  color: string;
  createdAt: Date;
}

const TagSchema = new Schema<ITag>(
  {
    _id: uuidIdField(),
    accountId: { type: String, required: true },
    userId: { type: String, required: true },
    name: { type: String, required: true },
    color: { type: String, required: true, default: '#3b82f6' },
  },
  { ...baseSchemaOptions({ createdAt: 'createdAt', updatedAt: false }), collection: 'tags' },
);
TagSchema.index({ accountId: 1 }, { name: 'idx_tags_account' });

// --- custom_fields ---
export interface ICustomField {
  _id: string;
  accountId: string;
  userId: string;
  fieldName: string;
  fieldType: string;
  fieldOptions: unknown;
  createdAt: Date;
}

const CustomFieldSchema = new Schema<ICustomField>(
  {
    _id: uuidIdField(),
    accountId: { type: String, required: true },
    userId: { type: String, required: true },
    fieldName: { type: String, required: true },
    fieldType: { type: String, required: true, default: 'text' },
    fieldOptions: { type: Schema.Types.Mixed, default: null },
  },
  {
    ...baseSchemaOptions({ createdAt: 'createdAt', updatedAt: false }),
    collection: 'custom_fields',
  },
);
CustomFieldSchema.index({ accountId: 1 }, { name: 'idx_custom_fields_account' });

// --- contact_notes ---
export interface IContactNote {
  _id: string;
  accountId: string;
  contactId: string;
  userId: string;
  noteText: string;
  createdAt: Date;
}

const ContactNoteSchema = new Schema<IContactNote>(
  {
    _id: uuidIdField(),
    accountId: { type: String, required: true },
    contactId: { type: String, required: true },
    userId: { type: String, required: true },
    noteText: { type: String, required: true },
  },
  {
    ...baseSchemaOptions({ createdAt: 'createdAt', updatedAt: false }),
    collection: 'contact_notes',
  },
);
ContactNoteSchema.index({ accountId: 1 }, { name: 'idx_contact_notes_account' });
ContactNoteSchema.index({ contactId: 1, createdAt: -1 }, { name: 'idx_contact_notes_contact_created' });

export const ContactModel: Model<IContact> =
  (mongoose.models.Contact as Model<IContact>) || mongoose.model<IContact>('Contact', ContactSchema);

export const TagModel: Model<ITag> =
  (mongoose.models.Tag as Model<ITag>) || mongoose.model<ITag>('Tag', TagSchema);

export const CustomFieldModel: Model<ICustomField> =
  (mongoose.models.CustomField as Model<ICustomField>) ||
  mongoose.model<ICustomField>('CustomField', CustomFieldSchema);

export const ContactNoteModel: Model<IContactNote> =
  (mongoose.models.ContactNote as Model<IContactNote>) ||
  mongoose.model<IContactNote>('ContactNote', ContactNoteSchema);
