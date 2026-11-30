// AG LABS: inbound media for Evolution accounts. meta-api.ts routes
// `evo.<instance>.<messageId>` media ids here, so the webhook's media
// mirror and the /api/whatsapp/media proxy work unchanged.
import { evolutionClientFromEnv, type EvolutionClient } from './client';
import { parseEvolutionMediaId } from './webhook';

const DATA_URL = /^data:([^;,]+)?(?:;[^,]*)?;base64,([\s\S]*)$/;

/**
 * Same contract as meta-api's getMediaUrl. The "download URL" is a data
 * URL, because Evolution hands the decrypted bytes back directly; the
 * matching downloadMedia guard decodes it without a network call.
 */
export async function getEvolutionMediaUrl(
  args: { mediaId: string; accessToken: string },
  client: EvolutionClient | null = evolutionClientFromEnv()
): Promise<{ url: string; mimeType: string; fileSize: number | null }> {
  const parsed = parseEvolutionMediaId(args.mediaId);
  if (!parsed) throw new Error('Invalid Evolution media id');
  if (!client) throw new Error('Evolution API is not configured');

  const media = await client.getMediaBase64(parsed.instance, args.accessToken, {
    messageId: parsed.messageId,
  });
  const mimeType =
    media.mimetype?.split(';')[0].trim() || 'application/octet-stream';
  return {
    url: `data:${mimeType};base64,${media.base64}`,
    mimeType,
    fileSize: Math.floor((media.base64.replace(/=+$/, '').length * 3) / 4),
  };
}

/** Bytes of a base64 data URL, or null for any other URL. */
export function decodeEvolutionDataUrl(
  url: string
): { buffer: Buffer; contentType: string } | null {
  if (!url.startsWith('data:')) return null;
  const m = DATA_URL.exec(url);
  if (!m) return null;
  return {
    buffer: Buffer.from(m[2], 'base64'),
    contentType: m[1] || 'application/octet-stream',
  };
}
