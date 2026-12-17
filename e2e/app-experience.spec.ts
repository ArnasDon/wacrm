// The inbox stays alive between screens: coming back paints what was there,
// asks for nothing it already has, and keeps the agent's place.

import { randomUUID } from 'node:crypto';
import { expect, test, type Page } from '@playwright/test';
import { loginAs } from './support/auth';
import { inboxFixture } from './support/inbox';

const list = (page: Page) => page.getByTestId('conversation-list');
const row = (page: Page, id: string) =>
  list(page).locator(`button[data-conversation-id="${id}"]`);
/** Client-side navigation through whichever menu this viewport shows. */
const go = async (page: Page, href: string) => {
  await page.locator(`nav a[href="${href}"]:visible`).first().click();
  await expect(page).toHaveURL(new RegExp(`${href}$`));
};
const singlePane = (page: Page) => page.viewportSize()!.width < 1024;

/** Full reads of the list, as opposed to one row or what changed. */
function countFullReads(page: Page) {
  const seen: string[] = [];
  page.on('request', (request) => {
    const url = new URL(request.url());
    if (
      url.pathname.endsWith('/rest/v1/conversations') &&
      url.searchParams.get('select')?.includes('contact') &&
      !url.searchParams.has('updated_at') &&
      !url.searchParams.has('id')
    )
      seen.push(request.url());
  });
  return seen;
}
/** Every time a spinner becomes visible in the main area. */
const watchSpinners = (page: Page) =>
  page.evaluate(() => {
    const state = window as unknown as { spinners: number; spinning: boolean };
    state.spinners = 0;
    state.spinning = false;
    new MutationObserver(() => {
      const now = [...document.querySelectorAll('main .animate-spin')].some(
        (node) => node.getBoundingClientRect().width > 0
      );
      if (now && !state.spinning) state.spinners++;
      state.spinning = now;
    }).observe(document.body, { childList: true, subtree: true });
  });
const spinners = (page: Page) =>
  page.evaluate(() => (window as unknown as { spinners: number }).spinners);

/** Enough chats to scroll, older than anything the other fixtures create. */
async function manyChats(count = 90) {
  const fixture = await inboxFixture();
  const { data: owner } = await fixture.admin
    .from('conversations')
    .select('user_id')
    .eq('id', fixture.id)
    .single();
  const rows = Array.from({ length: count }, (_, i) => ({
    contact: randomUUID(),
    id: randomUUID(),
    name: `Scroll ${String(i).padStart(3, '0')}`,
  }));
  const contacts = await fixture.admin.from('contacts').insert(
    rows.map(({ contact, name }) => ({
      id: contact,
      account_id: fixture.accountId,
      user_id: owner!.user_id,
      name,
      phone: '',
    }))
  );
  if (contacts.error) throw contacts.error;
  const conversations = await fixture.admin.from('conversations').insert(
    rows.map(({ contact, id }, i) => ({
      id,
      contact_id: contact,
      account_id: fixture.accountId,
      user_id: owner!.user_id,
      status: 'open',
      last_message_text: `Mensaje ${i}`,
      last_message_at: new Date(Date.UTC(2026, 0, 1) - i * 60_000).toISOString(),
    }))
  );
  if (conversations.error) throw conversations.error;
  return {
    fixture,
    rows,
    async cleanup() {
      await fixture.admin
        .from('contacts')
        .delete()
        .in(
          'id',
          rows.map(({ contact }) => contact)
        );
      await fixture.cleanup();
    },
  };
}

test('returning to the inbox shows it at once, with its place, filter and draft', async ({
  page,
}) => {
  const { fixture, rows, cleanup } = await manyChats();
  try {
    await fixture.message();
    await loginAs(page, 'acmeAgent');
    await page.goto('/inbox');
    await row(page, fixture.id).click();
    const input = page.locator('textarea').first();
    await expect(input).toBeEnabled();
    await input.fill('Borrador a medias');
    if (singlePane(page))
      await page
        .getByRole('button', { name: /Volver a conversaciones|Back to conv/i })
        .click();

    // Scroll past the first chunk of rows.
    const target = row(page, rows[60].id);
    const viewport = page.locator(
      '[data-slot="scroll-area-viewport"]:has([data-testid="conversation-list"])'
    );
    await expect(async () => {
      await viewport.evaluate((node) => (node.scrollTop += 1200));
      await expect(target).toBeAttached({ timeout: 200 });
    }).toPass();
    await target.scrollIntoViewIfNeeded();
    await page.waitForTimeout(200);
    const before = await target.boundingBox();

    const reads = countFullReads(page);
    await watchSpinners(page);
    await go(page, '/notifications');
    await expect(list(page)).toHaveCount(0);
    await go(page, '/inbox');
    await expect(target).toBeInViewport();
    expect(Math.abs((await target.boundingBox())!.y - before!.y)).toBeLessThan(3);
    await page.waitForTimeout(1000);
    expect(reads).toEqual([]);

    // Filters survive as well, and changing one starts from the top.
    await page.getByPlaceholder(/Buscar|Search/i).fill(fixture.name);
    await expect(row(page, fixture.id)).toBeInViewport();
    await go(page, '/notifications');
    const spun = await spinners(page);
    await go(page, '/inbox');
    await expect(page.getByPlaceholder(/Buscar|Search/i)).toHaveValue(
      fixture.name
    );
    await expect(row(page, fixture.id)).toBeVisible();
    expect(await spinners(page)).toBe(spun);
    await row(page, fixture.id).click();
    await expect(page.locator('textarea').first()).toHaveValue(
      'Borrador a medias'
    );
  } finally {
    await cleanup();
  }
});

test('a message that arrives on another screen is already there, and still unread', async ({
  page,
}) => {
  const fixture = await inboxFixture();
  try {
    await loginAs(page, 'acmeAgent');
    await page.goto('/inbox');
    await row(page, fixture.id).click();
    await expect(page.locator('textarea').first()).toBeEnabled();
    if (singlePane(page))
      await page
        .getByRole('button', { name: /Volver a conversaciones|Back to conv/i })
        .click();
    else await page.locator('nav a[href="/inbox"]:visible').first().click();
    await go(page, '/notifications');
    const message = await fixture.message();
    await page.waitForTimeout(1500);
    expect((await fixture.state()).unread_count).toBe(1);
    await go(page, '/inbox');
    await expect(row(page, fixture.id)).toContainText(message.content_text, {
      timeout: 1000,
    });
    await expect(row(page, fixture.id).locator('[data-unread-count]')).toHaveText(
      '1'
    );
    await page.waitForTimeout(800);
    expect((await fixture.state()).unread_count).toBe(1);
  } finally {
    await fixture.cleanup();
  }
});

test('a new message moves its chat to the top without moving what is being read', async ({
  page,
}) => {
  const { fixture, rows, cleanup } = await manyChats(60);
  try {
    await loginAs(page, 'acmeAgent');
    await page.goto('/inbox');
    await expect(page.locator('[data-realtime-connected="true"]')).toBeVisible();
    const reading = row(page, rows[20].id);
    await reading.scrollIntoViewIfNeeded();
    await page.waitForTimeout(200);
    const before = (await reading.boundingBox())!;
    const bumped = await fixture.admin
      .from('conversations')
      .update({
        last_message_text: 'Recién llegado',
        last_message_at: new Date(Date.now() + 60_000).toISOString(),
      })
      .eq('id', rows[30].id);
    expect(bumped.error).toBeNull();
    await expect(
      list(page).locator('[data-conversation-id]').first()
    ).toContainText('Recién llegado');
    expect(
      Math.abs((await reading.boundingBox())!.y - before.y)
    ).toBeLessThan(3);
  } finally {
    await cleanup();
  }
});

for (const user of ['acmeOwner', 'acmeAgent'])
  test(`phone rows line up with the search box on both sides (${user})`, async ({
    page,
  }) => {
    const fixture = await inboxFixture(`Nombre ${'larguísimo '.repeat(12)}`);
    try {
      await loginAs(page, user);
      for (const unread of [false, true]) {
        if (unread) await fixture.message();
        for (const width of [320, 360, 390, 414, 462, 639, 768, 1023]) {
          await page.setViewportSize({ width, height: 800 });
          await page.goto('/inbox');
          const item = row(page, fixture.id);
          await expect(item.locator('time')).toBeVisible();
          if (unread)
            await expect(item.locator('[data-unread-count]')).toBeVisible();
          const edges = await page.evaluate((id) => {
            const box = (node: Element | null) => node!.getBoundingClientRect();
            const chat = document.querySelector(
              `button[data-conversation-id="${id}"]`
            )!;
            const search = box(document.querySelector('main input'));
            return {
              left: box(chat.firstElementChild).left - search.left,
              time: box(chat.querySelector('time')).right - search.right,
              status: box(chat.querySelector('[data-status="open"]')).right - search.right,
              overflow:
                document.documentElement.scrollWidth -
                document.documentElement.clientWidth,
            };
          }, fixture.id);
          for (const value of Object.values(edges))
            expect(Math.abs(value), `${width}px ${JSON.stringify(edges)}`).toBeLessThanOrEqual(1);
        }
      }
    } finally {
      await fixture.cleanup();
    }
  });

test('on a phone, deleting is in the chat actions and only for the owner', async ({
  page,
  browser,
}) => {
  test.skip(!singlePane(page), 'desktop keeps the menu in the list');
  const fixture = await inboxFixture();
  const open = async (target: Page) => {
    await target.goto(`/inbox/${fixture.id}`);
    await expect(target.locator('textarea').first()).toBeEnabled();
    await target
      .getByRole('button', { name: /Acciones de conversación|Conversation actions/i })
      .click();
    await expect(target.getByRole('menu')).toBeVisible();
    return target.getByRole('menuitem', { name: /Borrar conversación|Delete conversation/i });
  };
  const context = await browser.newContext({ viewport: page.viewportSize()! });
  try {
    const agent = await context.newPage();
    await loginAs(agent, 'acmeAgent');
    await expect(await open(agent)).toHaveCount(0);

    await loginAs(page, 'acmeOwner');
    await (await open(page)).click();
    await page
      .getByRole('dialog')
      .getByRole('button', { name: /Borrar|Delete|Eliminar/i })
      .click();
    await expect(page).toHaveURL(/\/inbox$/);
    await expect(row(page, fixture.id)).toHaveCount(0);
    const { data } = await fixture.admin
      .from('conversations')
      .select('id')
      .eq('id', fixture.id);
    expect(data).toEqual([]);
  } finally {
    await context.close();
    await fixture.cleanup();
  }
});

test('a failed first load says so and recovers on demand', async ({ page }) => {
  const fixture = await inboxFixture();
  try {
    await loginAs(page, 'acmeAgent');
    await page.route('**/rest/v1/conversations?*', (route) => route.abort());
    await page.goto('/inbox');
    const retry = page.getByRole('button', { name: /Reintentar|Try again/i });
    await expect(retry).toBeVisible();
    await page.unroute('**/rest/v1/conversations?*');
    await retry.click();
    await expect(row(page, fixture.id)).toBeVisible();
  } finally {
    await fixture.cleanup();
  }
});

test('the other screens also come back without a spinner', async ({ page }) => {
  await loginAs(page, 'acmeAgent');
  await page.goto('/notifications');
  await expect(page.locator('main .animate-spin')).toHaveCount(0);
  await page.waitForTimeout(500);
  await go(page, '/inbox');
  await expect(list(page)).toBeVisible();
  await watchSpinners(page);
  await go(page, '/notifications');
  await page.waitForTimeout(800);
  expect(await spinners(page)).toBe(0);
});

test('reduced motion keeps every entrance in place', async ({ page }) => {
  test.skip(!singlePane(page), 'the sliding panes are a phone layout');
  const fixture = await inboxFixture();
  try {
    await page.emulateMedia({ reducedMotion: 'reduce' });
    await loginAs(page, 'acmeAgent');
    await page.goto('/inbox');
    await row(page, fixture.id).click();
    const shift = () =>
      page
        .getByTestId('message-thread')
        .evaluate((node) =>
          getComputedStyle(node).getPropertyValue('--motion-x').trim()
        );
    expect(await shift()).toBe('0');
    await page.emulateMedia({ reducedMotion: 'no-preference' });
    expect(await shift()).toBe('12px');
  } finally {
    await fixture.cleanup();
  }
});
