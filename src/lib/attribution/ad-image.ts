// ============================================================
// Copy of the image of the ad that brought a customer.
//
// Meta sends a direct address and does not say how long it lasts, so the file
// is kept as soon as the message arrives. Migration 087 writes the job down
// with the touch itself, and the deletion of the copy with that of the chat.
// ============================================================

import { registerHandler } from '@/lib/jobs';
import { log } from '@/lib/observability/log';
import { supabaseAdmin } from '@/lib/supabase/admin';
import { isBlockedDestination, pinnedFetch } from '@/lib/webhooks/pinned-fetch';

import type { WhatsAppReferral } from './capture';

/** Written by `attribution_event_ad` in migration 087. */
export const AD_IMAGE_JOB = 'attribution.image';

const BUCKET = 'chat-media';
const MAX_BYTES = 5 * 1024 * 1024;
const TIMEOUT_MS = 15_000;

/** By its first bytes: the declared type is whatever the server says. */
function imageType(bytes: Uint8Array): string | null {
  const ascii = (from: number, to: number) => String.fromCharCode(...bytes.subarray(from, to));
  if (bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) return 'image/jpeg';
  if (ascii(0, 8) === '\x89PNG\r\n\x1a\n') return 'image/png';
  if (ascii(0, 4) === 'RIFF' && ascii(8, 12) === 'WEBP') return 'image/webp';
  return null;
}

/** Up to `MAX_BYTES`; null when it has more. The rest is never read. */
async function readCapped(response: Response): Promise<Uint8Array | null> {
  if (Number(response.headers.get('content-length')) > MAX_BYTES) {
    await response.body?.cancel();
    return null;
  }
  const chunks: Uint8Array[] = [];
  let total = 0;
  // Leaving the loop closes the connection.
  for await (const chunk of (response.body ?? []) as AsyncIterable<Uint8Array>) {
    total += chunk.byteLength;
    if (total > MAX_BYTES) return null;
    chunks.push(chunk);
  }
  return new Uint8Array(Buffer.concat(chunks));
}

type Download = { bytes: Uint8Array; type: string } | { refused: string };

/** Throws when another attempt may succeed. */
async function download(url: string, signal: AbortSignal): Promise<Download> {
  let response: Response;
  try {
    response = await pinnedFetch(url, {
      signal: AbortSignal.any([signal, AbortSignal.timeout(TIMEOUT_MS)]),
    });
  } catch (error) {
    if (isBlockedDestination(error)) return { refused: 'blocked' };
    throw error;
  }
  if (!response.ok) {
    await response.body?.cancel();
    if (response.status === 429 || response.status >= 500) throw new Error(`Ad image: ${response.status}`);
    return { refused: String(response.status) };
  }
  const bytes = await readCapped(response);
  if (!bytes) return { refused: 'too_large' };
  const type = imageType(bytes);
  return type ? { bytes, type } : { refused: 'not_an_image' };
}

/** The picture of an image ad, or the thumbnail of a video one. */
function imageUrl(referral: WhatsAppReferral | null): string | null {
  for (const value of [referral?.image_url, referral?.thumbnail_url]) {
    const url = typeof value === 'string' ? URL.parse(value.trim()) : null;
    if (url?.protocol === 'https:') return url.href;
  }
  return null;
}

registerHandler<{ ad: string }>(
  AD_IMAGE_JOB,
  async ({ ad }, job) => {
    const db = supabaseAdmin();
    const bucket = db.storage.from(BUCKET);
    const path = `account-${job.accountId}/ads/${ad}`;
    const discard = async () => {
      const { error } = await bucket.remove([path]);
      if (error) throw error;
    };

    const { data: card, error } = await db
      .from('conversation_ads')
      .select('image_path, event:attribution_events(raw)')
      .eq('id', ad)
      .eq('account_id', job.accountId)
      .maybeSingle();
    if (error) throw error;
    // Deleted meanwhile: an earlier attempt may have left the file.
    if (!card) return discard();
    if (card.image_path) return;

    const event = card.event as unknown as { raw: WhatsAppReferral | null } | null;
    const url = imageUrl(event?.raw ?? null);
    if (!url) return;
    const image = await download(url, job.signal);
    if ('refused' in image) {
      log.warn('attribution.image_unavailable', { code: image.refused });
      return;
    }

    const { error: uploadError } = await bucket.upload(path, image.bytes, {
      contentType: image.type,
      upsert: true,
    });
    if (uploadError) throw uploadError;
    const { data: saved, error: saveError } = await db
      .from('conversation_ads')
      .update({ image_path: path })
      .eq('id', ad)
      .eq('account_id', job.accountId)
      .select('id');
    if (saveError) throw saveError;
    if (saved.length === 0) await discard();
  },
  { concurrency: 2, perAccount: 1, timeoutMs: 60_000 },
);
