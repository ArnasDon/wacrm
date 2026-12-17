// Borrar un contacto desde la pantalla retira sus adjuntos de Storage, salvo
// los que otro chat sigue usando (PRIV-003). Con Storage y la cola de verdad.

import { expect, test } from '@playwright/test';
import { createClient } from '@supabase/supabase-js';
import { loginAs } from './support/auth';

const SUPABASE_URL = process.env.NEXT_PUBLIC_SUPABASE_URL ?? 'http://127.0.0.1:54321';

test('los adjuntos de un contacto borrado dejan de existir; los compartidos siguen', async ({
  page,
  request,
}) => {
  test.skip(page.viewportSize()!.width < 1024, 'El borrado es el mismo: basta una vez');
  test.setTimeout(120_000);
  const db = createClient(SUPABASE_URL, process.env.SUPABASE_SERVICE_ROLE_KEY!, {
    auth: { persistSession: false },
  });
  const must = <T>({ data, error }: { data: T; error: { message: string } | null }) => {
    if (error || data === null) throw new Error(error?.message ?? 'sin datos');
    return data as NonNullable<T>;
  };

  await loginAs(page, 'acmeOwner');
  const owner = must(
    await db
      .from('profiles')
      .select('user_id, account_id')
      .eq('email', 'e2e-acme-owner@local.test')
      .single(),
  );
  const run = Date.now();
  const bucket = db.storage.from('chat-media');
  const upload = async (name: string) => {
    const path = `account-${owner.account_id}/e2e-${run}-${name}.pdf`;
    must(await bucket.upload(path, Buffer.from('%PDF-1.4 e2e'), { contentType: 'application/pdf' }));
    return bucket.getPublicUrl(path).data.publicUrl;
  };
  const person = async (name: string, phone: string, files: string[]) => {
    const row = { account_id: owner.account_id, user_id: owner.user_id };
    const contact = must(
      await db.from('contacts').insert({ ...row, name, phone }).select('id').single(),
    );
    const chat = must(
      await db.from('conversations').insert({ ...row, contact_id: contact.id }).select('id').single(),
    );
    for (const media_url of files) {
      must(
        await db
          .from('messages')
          .insert({
            conversation_id: chat.id,
            sender_type: 'agent',
            content_type: 'document',
            content_text: 'adjunto',
            media_url,
          })
          .select('id'),
      );
    }
    return contact.id as string;
  };

  const [own, shared] = [await upload('propio'), await upload('compartido')];
  const leaving = `Borrar ${run}`;
  await person(leaving, `519${String(run).slice(-8)}`, [own, shared]);
  const staying = await person(`Seguir ${run}`, `518${String(run).slice(-8)}`, [shared]);
  // Sin caché: lo que importa es si el archivo existe.
  const status = async (url: string) => (await request.get(`${url}?t=${Math.random()}`)).status();
  expect([await status(own), await status(shared)]).toEqual([200, 200]);

  try {
    await page.goto('/contacts');
    await page.getByPlaceholder(/search|buscar/i).first().fill(leaving);
    const line = page.getByRole('row').filter({ hasText: leaving });
    await line.getByRole('button').last().click();
    await page.getByRole('menuitem', { name: /delete|eliminar|borrar/i }).click();
    await page.getByRole('dialog').getByRole('button', { name: /delete|eliminar|borrar/i }).click();
    await expect(line).toHaveCount(0);

    await expect
      .poll(
        async () => {
          const cron = await request.get('/api/jobs/cron', {
            headers: { 'x-cron-secret': process.env.AUTOMATION_CRON_SECRET! },
          });
          expect(cron.status()).toBe(200);
          return status(own);
        },
        { timeout: 60_000, intervals: [2_000] },
      )
      .not.toBe(200);
    expect(await status(shared)).toBe(200);
  } finally {
    await db.from('contacts').delete().eq('id', staying);
    await db.from('contacts').delete().eq('name', leaving);
  }
});
