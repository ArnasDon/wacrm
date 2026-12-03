import { test, expect } from '@playwright/test';

test('Tom mostra as permissões do Faz sem cortar os nomes', async ({ page }) => {
  await page.addInitScript(() => localStorage.setItem('aglabs-ui-mode', 'assistente'));
  await page.goto('/assistente?painel=1');

  for (const name of ['Agir sozinho no interno', 'Enviar mensagens', 'Marcar ganho ou perdido']) {
    await expect(page.getByRole('switch', { name, exact: true })).toBeVisible();
    const label = page.getByText(name, { exact: true });
    await expect(label).toBeVisible();
    expect(await label.evaluate((el) => el.scrollWidth)).toBeLessThanOrEqual(await label.evaluate((el) => el.clientWidth));
  }
});
