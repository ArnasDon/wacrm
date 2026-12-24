import { markWhatsappConfigRegisteredFromInbound } from '@/lib/db/repositories/whatsapp.repo';

export async function markRegisteredFromInbound(
  accountId: string,
  configId: string,
  receivedAt: Date = new Date(),
): Promise<void> {
  try {
    await markWhatsappConfigRegisteredFromInbound(accountId, configId, receivedAt);
  } catch (err) {
    console.error(
      '[whatsapp] could not mark the number registered from an inbound message:',
      err,
    );
  }
}
