// AG LABS: storage name for mirrored Evolution media.
//
// Upstream names a mirrored file after the media id and `buildMediaPath`
// keeps only the first 40 characters of the name. Meta ids are 15–19
// digits, but ours are `evo.<instance>.<messageId>` and the instance alone
// is 38 characters, so every image of an account became the same object
// and each new one overwrote the others. The file name gets a 20-digit
// hash of the id instead: short, stable across redeliveries (the mirror
// relies on that), and stripped from download names like Meta's ids.
import { createHash } from 'node:crypto';
import { isEvolutionMediaId } from '@/lib/whatsapp/evolution/webhook';

export function mirrorMediaFileId(mediaId: string): string {
  if (!isEvolutionMediaId(mediaId)) return mediaId;
  const hex = createHash('sha256').update(mediaId).digest('hex').slice(0, 16);
  return BigInt(`0x${hex}`).toString().padStart(20, '0');
}
