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
    const id = ad.album ? undefined : byWamid.get(ad.wamid);
    if (id) result.set(id, ad);
  }
  const albums = ads
    .filter((ad) => ad.album)
    .sort((one, other) => Date.parse(one.occurred_at) - Date.parse(other.occurred_at));
  const taken = new Set<string>();
  for (const ad of albums) {
    const id = firstPhoto(ad, messages, hasOlder, taken);
    if (!id) continue;
    taken.add(id);
    // A photo that also brought its own ad keeps that one.
    if (!result.has(id)) result.set(id, ad);
  }
  return result;
}

function firstPhoto(
  ad: ConversationAd,
  messages: Message[],
  hasOlder: boolean,
  /** Photos that are already the first of another album. */
  taken: Set<string>
): string | undefined {
  const notice = Date.parse(ad.occurred_at);
  // The album may begin in the part not loaded: better no card than on
  // another photo.
  const loadedSince = (time: number) =>
    !hasOlder || !messages[0] || Date.parse(messages[0].created_at) < time;
  const photoBetween = (from: number, to: number) =>
    messages.find((message) => {
      const at = Date.parse(message.created_at);
      return (
        message.sender_type === 'customer' &&
        (message.content_type === 'image' || message.content_type === 'video') &&
        !taken.has(message.id) &&
        at >= from &&
        at <= to
      );
    })?.id;

  if (!loadedSince(notice)) return undefined;
  // One from just before may be of something else: only when there is no other.
  return (
    photoBetween(notice, notice + ALBUM_MS) ??
    (loadedSince(notice - EARLY_MS) ? photoBetween(notice - EARLY_MS, notice) : undefined)
  );
}
