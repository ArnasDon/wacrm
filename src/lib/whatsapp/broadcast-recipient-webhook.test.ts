import { describe, expect, it } from 'vitest';
import {
  BROADCAST_REPLY_WINDOW_MS,
  isReplyAttributable,
} from './broadcast-recipient-webhook';

const NOW = new Date('2026-10-16T12:00:00.000Z');
const hoursAgo = (h: number) =>
  new Date(NOW.getTime() - h * 3600_000).toISOString();

describe('isReplyAttributable', () => {
  it('accepts a sent, delivered or read row inside the reply window', () => {
    for (const status of ['sent', 'delivered', 'read']) {
      expect(
        isReplyAttributable({ id: 'r', status, sent_at: hoursAgo(2) }, NOW),
      ).toBe(true);
    }
  });

  it('rejects a row already replied, failed, or never sent', () => {
    expect(
      isReplyAttributable({ id: 'r', status: 'replied', sent_at: hoursAgo(2) }, NOW),
    ).toBe(false);
    expect(
      isReplyAttributable({ id: 'r', status: 'failed', sent_at: hoursAgo(2) }, NOW),
    ).toBe(false);
    expect(
      isReplyAttributable({ id: 'r', status: 'pending', sent_at: null }, NOW),
    ).toBe(false);
  });

  it('rejects a row sent before the reply window', () => {
    const justOutside = new Date(
      NOW.getTime() - BROADCAST_REPLY_WINDOW_MS - 1,
    ).toISOString();
    expect(
      isReplyAttributable({ id: 'r', status: 'read', sent_at: justOutside }, NOW),
    ).toBe(false);
  });
});
