// AG LABS: phone status for Evolution accounts. meta-api.ts routes
// verifyPhoneNumber and getPhoneNumberHealth here for `evo:` ids, so the
// settings overview, the dashboard health chip and the config GET report
// an Evolution number the same way they report a Meta one.
import { evolutionClientFromEnv, type EvolutionClient } from './client';
import { evolutionInstanceFromPhoneNumberId } from './provider';

export interface EvolutionPhoneInfo {
  id: string;
  display_phone_number: string;
  verified_name?: string;
  quality_rating?: string;
}

export async function evolutionPhoneInfo(
  args: { phoneNumberId: string },
  client: EvolutionClient | null = evolutionClientFromEnv()
): Promise<EvolutionPhoneInfo> {
  const instance = evolutionInstanceFromPhoneNumberId(args.phoneNumberId);
  if (!instance) throw new Error('Invalid Evolution phone number id');
  if (!client) throw new Error('Evolution API is not configured');

  const info = await client.fetchInstance(instance);
  if (!info) throw new Error('WhatsApp instance not found');
  if (info.state !== 'open') {
    throw new Error('WhatsApp is not connected. Scan the QR code again.');
  }
  return {
    id: args.phoneNumberId,
    display_phone_number: info.phoneNumber ? `+${info.phoneNumber}` : '',
    ...(info.profileName ? { verified_name: info.profileName } : {}),
  };
}
