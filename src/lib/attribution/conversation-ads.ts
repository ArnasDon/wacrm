import type { Message } from '@/types';

/** The ad that brought one message: a row of `conversation_ads` (migration 087). */
export interface ConversationAd {
  id: string;
  wamid: string;
  /** `wamid` is the notice of an album, which is not in the chat. */
  album: boolean;
  is_post: boolean;
  is_video: boolean;
  reference: string | null;
  headline: string | null;
  body: string | null;
  source_url: string | null;
  image_path: string | null;
  occurred_at: string;
}

/** Meta dates to the second, and the photos can overtake their notice. */
const EARLY_MS = 10_000;
/** A slow upload still belongs to the album; a photo of another day does not. */
const ALBUM_MS = 60 * 60_000;

/**
 * Which message shows each ad, by message id. `messages` is what the screen
 * has, in its order; with `hasOlder`, there are earlier ones it has not read.
 */
export function adsByMessage(
  ads: ConversationAd[],
  messages: Message[],
  hasOlder: boolean
): Map<string, ConversationAd> {
  const result = new Map<string, ConversationAd>();
  if (ads.length === 0) return result;
  const byWamid = new Map(messages.map((message) => [message.message_id, message.id]));
  for (const ad of ads) {
    const id = ad.album ? firstPhoto(ad, messages, hasOlder) : byWamid.get(ad.wamid);
    // A photo that also brought its own ad keeps that one.
    if (id && !(ad.album && result.has(id))) result.set(id, ad);
  }
  return result;
}

function firstPhoto(
  ad: ConversationAd,
  messages: Message[],
  hasOlder: boolean
): string | undefined {
  const from = Date.parse(ad.occurred_at) - EARLY_MS;
  // The album may begin in the part not loaded: better no card than on
  // another photo.
  if (hasOlder && messages[0] && Date.parse(messages[0].created_at) >= from) return undefined;
  return messages.find((message) => {
    const at = Date.parse(message.created_at);
    return (
      message.sender_type === 'customer' &&
      (message.content_type === 'image' || message.content_type === 'video') &&
      at >= from &&
      at <= from + EARLY_MS + ALBUM_MS
    );
  })?.id;
}
