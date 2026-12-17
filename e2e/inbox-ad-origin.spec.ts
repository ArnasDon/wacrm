import { randomUUID } from 'node:crypto';
import { expect, test } from '@playwright/test';
import { loginAs } from './support/auth';
import { inboxFixture } from './support/inbox';

// Runs on desktop and on the phone. The touch is inserted as the server does:
// the card comes from the database (migration 087).
const referral = (headline: string, extra: Record<string, unknown> = {}) => ({
  source_type: 'ad', source_id: '120226305854810726', source_url: 'https://fb.me/3cr4Wqqkv',
  headline, body: 'Texto del anuncio', media_type: 'image', ...extra,
});
type Fixture = Awaited<ReturnType<typeof inboxFixture>>;

async function touch(fixture: Fixture, wamid: string, raw: object, extra: Record<string, unknown> = {}) {
  const { data, error } = await fixture.admin
    .from('attribution_events')
    .insert({
      account_id: fixture.accountId, contact_id: fixture.contactId, conversation_id: fixture.id,
      wamid, source: 'meta_ads', raw, ...extra,
    })
    .select('id')
    .single();
  if (error) throw error;
  return data.id as string;
}

test('each message shows the ad it came from, without a reload', async ({ page }, info) => {
  const fixture = await inboxFixture();
  const wamids = [randomUUID(), randomUUID()].map((id) => `wamid.${id}`);
  try {
    await fixture.message({ content_text: 'Primer anuncio', message_id: wamids[0] });
    await fixture.message({ content_text: 'Sin anuncio' });
    await touch(fixture, wamids[0], referral('Suculentas de verano'));

    await loginAs(page, 'acmeAgent');
    await page.goto(`/inbox/${fixture.id}`);
    const row = (text: string) => page.getByTestId('message-thread').locator('[data-message-id]').filter({ hasText: text });
    await expect(row('Primer anuncio').getByTestId('message-ad')).toContainText('Suculentas de verano');
    await expect(row('Primer anuncio').getByRole('link')).toHaveAttribute('rel', 'noopener noreferrer');
    await expect(row('Sin anuncio').getByTestId('message-ad')).toHaveCount(0);

    // Back from another ad, with the touch saved after the message.
    await fixture.message({ content_text: 'Segundo anuncio', message_id: wamids[1] });
    await expect(row('Segundo anuncio')).toBeVisible();
    await touch(fixture, wamids[1], referral('Macetas', { media_type: 'video' }));
    // A channel that is slow to join is retried after 10 s, and reads the cards again.
    await expect(row('Segundo anuncio').getByTestId('message-ad')).toContainText('Macetas', { timeout: 25_000 });
    await expect(row('Primer anuncio').getByTestId('message-ad')).toContainText('Suculentas de verano');

    const card = (await row('Segundo anuncio').getByTestId('message-ad').boundingBox())!;
    const width = page.viewportSize()!.width;
    expect(card.x).toBeGreaterThanOrEqual(0);
    expect(card.x + card.width).toBeLessThanOrEqual(width);
    expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)).toBeLessThanOrEqual(1);
    await info.attach('ad-origin', { body: await page.screenshot(), contentType: 'image/png' });
  } finally {
    await fixture.cleanup();
  }
});

test('the ad of an album goes on its first photo', async ({ page }) => {
  const fixture = await inboxFixture();
  try {
    await touch(fixture, `wamid.${randomUUID()}`, referral('Álbum'), {
      album_notice: true, occurred_at: new Date(Date.now() - 3000).toISOString(),
    });
    for (const [text, ago] of [['Foto uno', 2000], ['Foto dos', 1000]] as const)
      await fixture.message({
        content_type: 'image', content_text: text, media_url: null, created_at: new Date(Date.now() - ago).toISOString(),
      });
    await loginAs(page, 'acmeAgent');
    await page.goto(`/inbox/${fixture.id}`);
    const row = (text: string) => page.getByTestId('message-thread').locator('[data-message-id]').filter({ hasText: text });
    await expect(row('Foto uno').getByTestId('message-ad')).toContainText('Álbum');
    await expect(row('Foto dos').getByTestId('message-ad')).toHaveCount(0);
  } finally {
    await fixture.cleanup();
  }
});
