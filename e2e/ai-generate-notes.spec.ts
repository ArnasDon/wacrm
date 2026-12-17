// «Generar notas» de punta a punta, con la IA simulada: se confirma con cifras,
// el progreso sobrevive a recargar, se detiene y lo que está al día no gasta.
import { expect, test } from '@playwright/test';
import { loginAs } from './support/auth';
import { inboxFixture, providerFixture } from './support/inbox';

test('an administrator generates the missing notes, follows them and stops', async ({ page, request }, info) => {
  const cronSecret = process.env.AUTOMATION_CRON_SECRET;
  if (!cronSecret) throw new Error('Missing AUTOMATION_CRON_SECRET for local summary test');
  const cron = async () => {
    const response = await request.get('/api/ai/summary/cron', { headers: { 'x-cron-secret': cronSecret } });
    expect(response.ok()).toBe(true);
  };
  const startedAt = new Date().toISOString();
  const missing = await inboxFixture();
  const outdated = await inboxFixture();
  const current = await inboxFixture();
  const { admin, accountId } = missing;
  const provider = await providerFixture(missing);
  const calls = async (conversationId: string) => {
    const { count, error } = await admin.from('ai_usage_log').select('id', { count: 'exact', head: true })
      .eq('conversation_id', conversationId).eq('mode', 'summary');
    if (error) throw error;
    return count;
  };
  const note = async (conversationId: string) => {
    const { data, error } = await admin.from('ai_conversation_summaries')
      .select('note_text').eq('conversation_id', conversationId).maybeSingle();
    if (error) throw error;
    return data?.note_text ?? null;
  };

  try {
    // Los automáticos, apagados: el botón no depende de ellos.
    const config = await admin.from('ai_configs').update({
      model: 'e2e-summary-check', summary_on_close: false, summary_daily_enabled: false,
    }).eq('account_id', accountId);
    if (config.error) throw config.error;
    for (const fixture of [missing, outdated, current]) await fixture.message({ content_text: 'E2E-ACUERDO-ANTIGUO' });

    await loginAs(page, 'acmeAdmin');
    await page.goto('/agents');
    await page.getByRole('tab', { name: /^(Configuración|Setup|설정)$/ }).click();
    const block = page.getByRole('group', { name: /Generar notas ahora|Generate notes now/ });
    const generate = block.getByRole('button', { name: /^(Generar notas|Generate notes)$/ });
    const dialog = page.getByRole('dialog', { name: /^(Generar notas|Generate notes)$/ });
    const confirm = dialog.getByRole('button', { name: /^(Generar|Generate)$/ });
    const ended = block.getByText(/^(Terminado|Finished)/);
    const finish = () => expect(async () => {
      await cron();
      await expect(ended).toBeVisible({ timeout: 7_000 });
    }).toPass({ timeout: 90_000 });
    const start = async () => {
      await generate.click();
      await expect(dialog.getByText(/generar[aá]n? \d+ y se actualizar[aá]n? \d+|\d+ will be created and \d+ will be updated/)).toBeVisible();
      await confirm.click();
      await expect(block.getByRole('progressbar')).toBeVisible();
    };

    // Primera vuelta: deja al día las tres.
    await start();
    if (info.project.name === 'mobile-safari') {
      const stop = await block.getByRole('button', { name: /^(Detener|Stop)$/ }).boundingBox();
      expect(stop!.height).toBeGreaterThanOrEqual(44);
      expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
    }
    await page.reload();
    await page.getByRole('tab', { name: /^(Configuración|Setup|설정)$/ }).click();
    await expect(block.getByRole('progressbar')).toBeVisible();
    await finish();
    for (const { id } of [missing, outdated, current]) expect(await note(id)).toBe('Historial antiguo: sí. PDF: no.');

    // Un mensaje nuevo y un chat nuevo: solo esos dos vuelven a llamar.
    await outdated.message({ content_text: 'Mejor siete unidades' });
    const recent = await inboxFixture();
    try {
      await recent.message({ content_text: 'Recién llegado' });
      await start();
      await finish();
      expect(await calls(current.id)).toBe(1);
      expect(await calls(outdated.id)).toBe(2);
      expect(await calls(recent.id)).toBe(1);
      // Solo viajó la nota anterior con lo nuevo: el acuerdo antiguo no.
      expect(await note(outdated.id)).toBe('Historial antiguo: no. PDF: no.');

      // Nada pendiente: no deja empezar.
      await generate.click();
      await expect(dialog.getByText(/Todo está al día|Everything is up to date/)).toBeVisible();
      await expect(confirm).toBeDisabled();
      await page.keyboard.press('Escape');

      // Detener antes de que empiece: ni nota nueva ni llamada.
      await recent.message({ content_text: 'Otra pregunta' });
      await start();
      await block.getByRole('button', { name: /^(Detener|Stop)$/ }).click();
      await expect(block.getByText(/^(Detenido|Stopped)/)).toBeVisible();
      await cron();
      expect(await calls(recent.id)).toBe(1);
    } finally {
      await recent.cleanup();
    }
  } finally {
    // Las notas que se hicieron en los demás chats de la empresa de pruebas.
    const { data: others } = await admin.from('conversations').select('id').eq('account_id', accountId);
    await admin.from('ai_conversation_summaries').delete()
      .in('conversation_id', (others ?? []).map(({ id }) => id)).gte('updated_at', startedAt);
    await admin.from('ai_summary_runs').delete().eq('account_id', accountId);
    await provider.cleanup();
    for (const fixture of [missing, outdated, current]) await fixture.cleanup();
  }
});

test('whoever does not administer has no button and the server refuses', async ({ page }) => {
  await loginAs(page, 'acmeAgent');
  expect((await page.request.get('/api/ai/summary/run')).status()).toBe(403);
  expect((await page.request.post('/api/ai/summary/run', { data: { days: 30 } })).status()).toBe(403);
  await page.goto('/agents');
  await expect(page).not.toHaveURL(/\/agents/);
});
