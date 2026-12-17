// Accesibilidad automática en seis pantallas (TEST-009): axe bloquea las
// infracciones graves y críticas que no estén en KNOWN. Además, título, h1 y
// main únicos por ruta (A11Y-013) y los controles base medidos de verdad
// (A11Y-005, A11Y-011).

import AxeBuilder from '@axe-core/playwright';
import { expect, test, type Page } from '@playwright/test';
import { SECTIONS_WITHOUT_LAYOUT } from '../src/components/layout/sections';
import { loginAs } from './support/auth';
import { conversationsFor } from './support/fixtures';

const [chat] = conversationsFor('acme');

const SCREENS = {
  '/inbox': 'conversation-list',
  [`/inbox/${chat.id}`]: 'message-thread',
  '/contacts': null,
  '/dashboard': null,
  '/broadcasts/new': null,
  '/settings?tab=whatsapp': null,
} as const;

/** El acento por defecto y el más difícil de leer sobre blanco. */
const LOOKS = [
  { mode: 'dark', theme: 'violet' },
  { mode: 'light', theme: 'amber' },
];

/**
 * Lo que aún falta en cada pantalla, con su dueño. Quita cada línea al
 * corregirla: desde entonces no puede volver.
 */
const KNOWN: Record<string, string[]> = {
  // 3B: aviso ámbar de WhatsApp sin conectar.
  '/inbox': ['color-contrast'],
  // 3B: lo anterior y «Cambiar a nota interna», que se ve «Nota».
  // 3C: botones y fecha sin nombre en el panel del contacto.
  '/inbox/chat': ['color-contrast', 'label-content-name-mismatch', 'button-name', 'label'],
  // 3C: menú de cada fila.
  '/contacts': ['button-name'],
  // 3E: mostrar clave (16 px), copiar y dirección del webhook.
  '/settings?tab=whatsapp': ['button-name', 'label', 'target-size'],
};

const TAGS = ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa'];

async function violations(page: Page, known: string[] = []) {
  const { violations: found } = await new AxeBuilder({ page }).withTags(TAGS).analyze();
  return found
    .filter(({ id, impact }) => (impact === 'serious' || impact === 'critical') && !known.includes(id))
    .flatMap(({ id, nodes }) => nodes.map(({ target, any, all }) =>
      `${id} · ${target.join(' ')} · ${[...any, ...all][0]?.message ?? ''}`));
}

/** Espera a que la pantalla tenga datos y a que acaben las transiciones. */
async function settle(page: Page, testId: string | null = null) {
  await expect(testId ? page.getByTestId(testId) : page.locator('h1:visible').first()).toBeVisible({ timeout: 30_000 });
  await expect(page.locator('main .animate-spin:visible')).toHaveCount(0);
  await page.evaluate(() => Promise.allSettled(
    document.getAnimations()
      .filter((animation) => animation.effect?.getComputedTiming().iterations !== Infinity)
      .map((animation) => animation.finished)));
}

async function dress(page: Page, look: (typeof LOOKS)[number]) {
  await page.evaluate(({ mode, theme }) => {
    Object.assign(document.documentElement.dataset, { mode, theme });
  }, look);
  await page.waitForTimeout(300); // transition-colors
}

test('el acceso no tiene infracciones graves', async ({ page }) => {
  await page.goto('/login');
  await expect(page.locator('#email')).toBeVisible();
  for (const look of LOOKS) {
    await dress(page, look);
    expect(await violations(page, KNOWN['/login']), `${look.mode} ${look.theme}`).toEqual([]);
  }
});

test('las pantallas principales no tienen infracciones graves', async ({ page }) => {
  test.setTimeout(240_000);
  await loginAs(page, 'acmeOwner');
  const found: Record<string, string[]> = {};
  for (const [path, testId] of Object.entries(SCREENS)) {
    await page.goto(path);
    await settle(page, testId);
    for (const look of LOOKS) {
      await dress(page, look);
      const known = KNOWN[path === `/inbox/${chat.id}` ? '/inbox/chat' : path];
      const failures = await violations(page, known);
      if (failures.length) found[`${path} · ${look.mode} ${look.theme}`] = failures;
    }
  }
  expect(found).toEqual({});
});

test('un botón de icono sin nombre se detecta', async ({ page }) => {
  await loginAs(page, 'acmeAgent');
  await page.goto(`/inbox/${chat.id}`);
  await settle(page, 'message-thread');
  await page.evaluate(() => {
    const button = [...document.querySelectorAll('main button[aria-label]')]
      .find((node) => node.getBoundingClientRect().width > 0 && !node.textContent?.trim())!;
    button.removeAttribute('aria-label');
    button.removeAttribute('title');
  });
  expect((await violations(page)).some((line) => line.startsWith('button-name'))).toBe(true);
});

test('cada ruta tiene su título, un h1 y un main, y ningún texto sin traducir', async ({ page }) => {
  test.setTimeout(240_000);
  const raw: string[] = [];
  page.on('console', (message) => {
    if (message.text().includes('MISSING_MESSAGE')) raw.push(message.text());
  });
  await loginAs(page, 'acmeOwner');
  const titles = new Map<string, string>();
  for (const path of [
    '/dashboard', '/inbox', '/notifications', '/contacts', '/pipelines', '/campaigns', '/broadcasts',
    '/broadcasts/new', '/automations', '/flows', '/agents', '/settings', '/more',
  ]) {
    await page.goto(path);
    await settle(page);
    await expect(page.locator('h1:visible'), path).toHaveCount(1);
    await expect(page.locator('main:visible'), path).toHaveCount(1);
    // El título lo pone el layout de cada sección.
    if (SECTIONS_WITHOUT_LAYOUT.length) continue;
    const title = await page.title();
    expect(title, path).toMatch(/ — /);
    expect(titles.get(title), `${path} repite el título de otra ruta`).toBeUndefined();
    titles.set(title, path);
  }
  expect(raw).toEqual([]);
});

test('las casillas miden 16 px y se aciertan en 24', async ({ page }) => {
  test.skip(page.viewportSize()!.width < 1024, 'La tabla con casillas solo existe en escritorio');
  await loginAs(page, 'acmeOwner');
  await page.goto('/contacts');
  const box = page.locator('[data-slot=checkbox]').nth(1);
  await expect(box).toBeVisible({ timeout: 30_000 });
  const size = (await box.boundingBox())!;
  expect(size.width).toBeGreaterThanOrEqual(16);
  expect(size.height).toBeGreaterThanOrEqual(16);
  // Un clic a 11 px del centro sigue siendo de la casilla.
  await page.mouse.click(size.x + size.width / 2 - 11, size.y + size.height / 2);
  await expect(box).toHaveAttribute('aria-checked', 'true');
});

test('el foco del menú de cuenta se ve y su nombre incluye el visible', async ({ page }) => {
  test.skip(page.viewportSize()!.width < 1024, 'La cabecera con menú de cuenta es de escritorio');
  const { fullName } = await loginAs(page, 'acmeOwner');
  await page.goto('/contacts');
  const menu = page.locator('header').getByRole('button', { name: fullName });
  await expect(menu).toBeVisible({ timeout: 30_000 });
  const shadow = () => menu.evaluate((node) => getComputedStyle(node).boxShadow);
  const before = await shadow();
  for (let i = 0; i < 40 && !(await menu.evaluate((node) => node === document.activeElement)); i++) {
    await page.keyboard.press('Tab');
  }
  await expect(menu).toBeFocused();
  expect(await shadow()).not.toBe(before);
});
