import mongoose, { Schema, type Model } from 'mongoose';
import {
  ACCOUNT_ROLES,
  INVITE_ROLES,
  ISO_CURRENCY_RE,
  baseSchemaOptions,
  uuidIdField,
  type AccountRole,
  type InviteRole,
} from '../schema-helpers';

// --- accounts ---
export interface IAccount {
  _id: string;
  name: string;
  ownerUserId: string;
  defaultCurrency: string;
  replyTargetMinutes: number;
  createdAt: Date;
  updatedAt: Date;
}

const AccountSchema = new Schema<IAccount>(
  {
    _id: uuidIdField(),
    name: { type: String, required: true },
    ownerUserId: { type: String, required: true },
    defaultCurrency: {
      type: String,
      required: true,
      default: 'USD',
      validate: {
        validator: (v: string) => ISO_CURRENCY_RE.test(v),
        message: 'defaultCurrency must be a 3-letter uppercase ISO code',
      },
    },
    replyTargetMinutes: {
      type: Number,
      required: true,
      default: 5,
      min: 1,
      max: 1440,
      validate: { validator: Number.isInteger, message: 'replyTargetMinutes must be an integer' },
    },
  },
  { ...baseSchemaOptions(true), collection: 'accounts' },
);
AccountSchema.index({ ownerUserId: 1 }, { unique: true, name: 'idx_accounts_one_per_owner' });

// --- profiles ---
export interface IProfile {
  _id: string;
  userId: string;
  fullName: string;
  email: string;
  avatarUrl: string | null;
  role: string;
  betaFeatures: string[];
  accountId: string;
  accountRole: AccountRole;
  createdAt: Date;
  updatedAt: Date;
}

const ProfileSchema = new Schema<IProfile>(
  {
    _id: uuidIdField(),
    userId: { type: String, required: true },
    fullName: {
      type: String,
      default: '',
      validate: {
        validator: (v: unknown) => typeof v === 'string',
        message: 'fullName must be a string (empty string allowed)',
      },
    },
    email: { type: String, required: true },
    avatarUrl: { type: String, default: null },
    role: { type: String, default: 'user' },
    betaFeatures: { type: [String], required: true, default: [] },
    accountId: { type: String, required: true },
    accountRole: { type: String, required: true, enum: ACCOUNT_ROLES },
  },
  { ...baseSchemaOptions(true), collection: 'profiles' },
);
ProfileSchema.index({ userId: 1 }, { unique: true, name: 'profiles_user_id_key' });
ProfileSchema.index({ accountId: 1, accountRole: 1 }, { name: 'idx_profiles_account_role' });

// --- account_invitations ---
export interface IAccountInvitation {
  _id: string;
  accountId: string;
  tokenHash: string;
  role: InviteRole;
  createdByUserId: string | null;
  label: string | null;
  expiresAt: Date;
  acceptedAt: Date | null;
  acceptedByUserId: string | null;
  createdAt: Date;
}

const AccountInvitationSchema = new Schema<IAccountInvitation>(
  {
    _id: uuidIdField(),
    accountId: { type: String, required: true },
    tokenHash: { type: String, required: true },
    role: { type: String, required: true, enum: INVITE_ROLES },
    createdByUserId: { type: String, default: null },
    label: { type: String, default: null },
    expiresAt: { type: Date, required: true },
    acceptedAt: { type: Date, default: null },
    acceptedByUserId: { type: String, default: null },
  },
  {
    ...baseSchemaOptions({ createdAt: 'createdAt', updatedAt: false }),
    collection: 'account_invitations',
  },
);
AccountInvitationSchema.index({ tokenHash: 1 }, { unique: true, name: 'account_invitations_token_hash_key' });
AccountInvitationSchema.index(
  { accountId: 1, expiresAt: 1 },
  {
    name: 'idx_account_invitations_account_pending',
    partialFilterExpression: { acceptedAt: null },
  },
);

// --- member_presence ---
export const PRESENCE_STATUSES = ['online', 'away'] as const;
export type PresenceStatus = (typeof PRESENCE_STATUSES)[number];

export interface IMemberPresence {
  _id: string; // matches userId (PK in SQL)
  userId: string;
  accountId: string;
  status: PresenceStatus;
  lastSeenAt: Date;
}

const MemberPresenceSchema = new Schema<IMemberPresence>(
  {
    _id: { type: String, required: true },
    userId: { type: String, required: true },
    accountId: { type: String, required: true },
    status: { type: String, required: true, enum: PRESENCE_STATUSES, default: 'online' },
    lastSeenAt: { type: Date, required: true, default: () => new Date() },
  },
  { ...baseSchemaOptions(false), collection: 'member_presence' },
);
MemberPresenceSchema.index({ userId: 1 }, { unique: true, name: 'member_presence_user_id_key' });
MemberPresenceSchema.index({ accountId: 1 }, { name: 'member_presence_account_idx' });

export const AccountModel: Model<IAccount> =
  (mongoose.models.Account as Model<IAccount>) || mongoose.model<IAccount>('Account', AccountSchema);

export const ProfileModel: Model<IProfile> =
  (mongoose.models.Profile as Model<IProfile>) || mongoose.model<IProfile>('Profile', ProfileSchema);

export const AccountInvitationModel: Model<IAccountInvitation> =
  (mongoose.models.AccountInvitation as Model<IAccountInvitation>) ||
  mongoose.model<IAccountInvitation>('AccountInvitation', AccountInvitationSchema);

export const MemberPresenceModel: Model<IMemberPresence> =
  (mongoose.models.MemberPresence as Model<IMemberPresence>) ||
  mongoose.model<IMemberPresence>('MemberPresence', MemberPresenceSchema);
