import { describe, expect, it } from 'vitest';
import type { Message } from '@/types';
import { adsByMessage, type ConversationAd } from './conversation-ads';

const at = (seconds: number) => new Date(Date.UTC(2026, 11, 17, 12, 0, seconds)).toISOString();
const message = (id: string, seconds: number, extra: Partial<Message> = {}) =>
  ({
    id, message_id: `wamid.${id}`, conversation_id: 'c', sender_type: 'customer', content_type: 'image',
    status: 'delivered', created_at: at(seconds), ...extra,
  }) as Message;
const ad = (id: string, wamid: string, extra: Partial<ConversationAd> = {}) =>
  ({ id, wamid, album: false, occurred_at: at(0), ...extra }) as ConversationAd;
const ids = (result: Map<string, ConversationAd>) => [...result].map(([message, { id }]) => [message, id]);

describe('which message shows each ad', () => {
  it('the one that brought it', () => {
    const messages = [message('a', 0), message('b', 60), message('c', 120)];
    expect(ids(adsByMessage([ad('1', 'wamid.a'), ad('2', 'wamid.c')], messages, false))).toEqual([['a', '1'], ['c', '2']]);
  });

  it('none when its message is not on screen, or there is no ad', () => {
    expect(adsByMessage([ad('1', 'wamid.z')], [message('a', 0)], true).size).toBe(0);
    expect(adsByMessage([], [message('a', 0)], false).size).toBe(0);
  });
});

describe('an ad that came in the notice of an album', () => {
  const album = ad('1', 'wamid.notice', { album: true, occurred_at: at(30) });

  it('goes on its first photo or video, not on what was before or is ours', () => {
    const messages = [
      message('earlier', 0),
      message('text', 30, { content_type: 'text' }),
      message('ours', 30, { sender_type: 'agent' }),
      message('first', 31, { content_type: 'video' }),
      message('second', 31),
    ];
    expect(ids(adsByMessage([album], messages, false))).toEqual([['first', '1']]);
  });

  it('also when the photos were dated a moment before', () => {
    expect(ids(adsByMessage([album], [message('first', 28)], false))).toEqual([['first', '1']]);
  });

  it('rather on one after its notice than on one from just before', () => {
    expect(ids(adsByMessage([album], [message('other', 24), message('first', 31)], false))).toEqual([['first', '1']]);
  });

  it('two albums in a row keep a card each', () => {
    const next = ad('2', 'wamid.next', { album: true, occurred_at: at(37) });
    const messages = [message('one', 31), message('two', 32), message('three', 38)];
    for (const ads of [[album, next], [next, album]])
      expect(ids(adsByMessage(ads, messages, false))).toEqual([['one', '1'], ['three', '2']]);
  });

  it('not on a photo of another time', () => {
    expect(adsByMessage([album], [message('late', 30 + 3601)], false).size).toBe(0);
  });

  it('waits for the earlier messages if the album may begin there', () => {
    const loaded = [message('second', 31), message('third', 32)];
    expect(adsByMessage([album], loaded, true).size).toBe(0);
    expect(ids(adsByMessage([album], [message('first', 30), ...loaded], false))).toEqual([['first', '1']]);
    expect(ids(adsByMessage([album], [message('old', 0), ...loaded], true))).toEqual([['second', '1']]);
  });

  it('gives way to the ad of the photo itself', () => {
    const own = ad('2', 'wamid.first', { occurred_at: at(31) });
    for (const ads of [[album, own], [own, album]])
      expect(ids(adsByMessage(ads, [message('first', 31)], false))).toEqual([['first', '2']]);
  });
});
