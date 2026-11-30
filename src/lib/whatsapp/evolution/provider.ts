// AG LABS: WhatsApp provider per account (Evolution API).
// See docs/aglabs/adr/0001-evolution-api-como-provedor.md and
// supabase/migrations/9001_aglabs_whatsapp_provider.sql.
import type { WhatsAppConfig } from '@/types';

export const WHATSAPP_PROVIDERS = ['meta', 'evolution'] as const;
export type WhatsAppProvider = (typeof WHATSAPP_PROVIDERS)[number];

/** `whatsapp_config` row with the columns added by migration 9001. */
export interface WhatsAppConfigWithProvider extends WhatsAppConfig {
  provider: WhatsAppProvider;
  evolution_instance?: string | null;
  /** Encrypted with `encrypt()`, like `access_token`. */
  evolution_webhook_secret?: string | null;
}

/** Prefix that marks an Evolution account's `phone_number_id`. */
export const EVOLUTION_PHONE_NUMBER_PREFIX = 'evo:';

const INSTANCE_NAME = /^[a-z0-9][a-z0-9-]{2,62}$/;

export function isValidEvolutionInstanceName(name: string): boolean {
  return INSTANCE_NAME.test(name);
}

/** One instance per account; the name is derived from the account id. */
export function evolutionInstanceNameForAccount(accountId: string): string {
  const name = `wacrm-${accountId.toLowerCase().replace(/[^a-z0-9]/g, '')}`;
  if (!isValidEvolutionInstanceName(name)) {
    throw new Error('Invalid account id for an Evolution instance name');
  }
  return name;
}

export function evolutionPhoneNumberId(instance: string): string {
  if (!isValidEvolutionInstanceName(instance)) {
    throw new Error('Invalid Evolution instance name');
  }
  return `${EVOLUTION_PHONE_NUMBER_PREFIX}${instance}`;
}

export function isEvolutionPhoneNumberId(
  phoneNumberId: string | null | undefined
): boolean {
  return (
    typeof phoneNumberId === 'string' &&
    phoneNumberId.startsWith(EVOLUTION_PHONE_NUMBER_PREFIX)
  );
}

/** Instance name from an `evo:<instance>` id, or null for a Meta id. */
export function evolutionInstanceFromPhoneNumberId(
  phoneNumberId: string | null | undefined
): string | null {
  if (!isEvolutionPhoneNumberId(phoneNumberId)) return null;
  const instance = phoneNumberId!.slice(EVOLUTION_PHONE_NUMBER_PREFIX.length);
  return isValidEvolutionInstanceName(instance) ? instance : null;
}

/** Provider of a config row; rows written before migration 9001 are Meta. */
export function whatsappProviderOf(
  config: Pick<WhatsAppConfig, 'phone_number_id'> & { provider?: string | null }
): WhatsAppProvider {
  if (
    config.provider === 'evolution' ||
    isEvolutionPhoneNumberId(config.phone_number_id)
  ) {
    return 'evolution';
  }
  return 'meta';
}
