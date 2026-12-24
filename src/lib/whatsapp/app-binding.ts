import crypto from 'node:crypto';
import { saveWhatsappAppSecretBinding } from '@/lib/db/repositories/whatsapp.repo';
import { decrypt } from './encryption';
import { checkAppSecretOwnsToken } from './meta-api';
import type { WebhookSigner } from './webhook-signature';

export interface AppBindingConfig {
  id: string;
  account_id: string;
  access_token: string;
  app_secret_binding?: string | null;
}

const REJECTION_TTL_MS = 10 * 60 * 1000;
const rejectedUntil = new Map<string, number>();

export function forgetRejectedAppSecrets(): void {
  rejectedUntil.clear();
}

function bindingFor(appSecret: string, accessToken: string): string {
  return crypto
    .createHash('sha256')
    .update(JSON.stringify([appSecret, accessToken]))
    .digest('hex');
}

function wasRecentlyRejected(key: string): boolean {
  const until = rejectedUntil.get(key);
  if (until === undefined) return false;
  if (until > Date.now()) return true;
  rejectedUntil.delete(key);
  return false;
}

export async function isSignedByAccountApp(
  config: AppBindingConfig,
  signer: WebhookSigner,
): Promise<boolean> {
  if (!signer.hasOtherApps) return true;

  let accessToken: string;
  try {
    accessToken = decrypt(config.access_token);
  } catch {
    console.error(
      `[webhook] delivery for account ${config.account_id} ignored: its access token cannot be decrypted, so the signing app cannot be checked`,
    );
    return false;
  }

  const binding = bindingFor(signer.secret, accessToken);
  if (config.app_secret_binding === binding) return true;

  const rejectionKey = `${config.id}:${binding}`;
  if (wasRecentlyRejected(rejectionKey)) return false;

  const ownership = await checkAppSecretOwnsToken({
    accessToken,
    appSecret: signer.secret,
  });

  if (ownership === 'owner') {
    try {
      await saveWhatsappAppSecretBinding(config.account_id, config.id, binding);
    } catch (err) {
      console.error(
        '[webhook] could not save the Meta app binding:',
        err instanceof Error ? err.message : err,
      );
    }
    return true;
  }
  if (ownership === 'not_owner') {
    rejectedUntil.set(rejectionKey, Date.now() + REJECTION_TTL_MS);
    console.error(
      `[webhook] delivery for account ${config.account_id} ignored: it was signed by a different Meta app than the one behind the account's access token`,
    );
    return false;
  }
  console.error(
    `[webhook] delivery for account ${config.account_id} ignored: Meta could not confirm which app its access token belongs to`,
  );
  return false;
}
