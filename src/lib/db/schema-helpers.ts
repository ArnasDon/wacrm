import { randomUUID } from 'node:crypto';

export const ACCOUNT_ROLES = ['owner', 'admin', 'agent', 'viewer'] as const;
export type AccountRole = (typeof ACCOUNT_ROLES)[number];

export const INVITE_ROLES = ['admin', 'agent', 'viewer'] as const;
export type InviteRole = (typeof INVITE_ROLES)[number];

export const ISO_CURRENCY_RE = /^[A-Z]{3}$/;

export function newUuid(): string {
  return randomUUID();
}

export function uuidIdField() {
  return {
    type: String,
    default: newUuid,
  };
}

/**
 * Shared JSON / Object transform: expose string `_id` as `id`, drop `_id` and `__v`.
 */
export function baseSchemaOptions(
  timestamps: boolean | { createdAt?: string | boolean; updatedAt?: string | boolean } = true,
) {
  const transform = (_doc: unknown, ret: Record<string, unknown>) => {
    if (ret._id !== undefined) {
      ret.id = ret._id;
      delete ret._id;
    }
    return ret;
  };
  return {
    _id: true as const,
    versionKey: false as const,
    timestamps,
    toJSON: { virtuals: true as const, transform },
    toObject: { virtuals: true as const, transform },
  };
}

export function isMongoDuplicateKeyError(err: unknown): boolean {
  if (!err || typeof err !== 'object') return false;
  const code = (err as { code?: unknown }).code;
  return code === 11000 || code === 11001;
}

export function normalizePhoneDigits(phone: string): string {
  return phone.replace(/\D/g, '');
}
