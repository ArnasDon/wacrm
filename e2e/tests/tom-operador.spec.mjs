import { randomUUID } from 'node:crypto';
import { test, expect } from '@playwright/test';
import { remote } from '../lib/remote.mjs';

test('Tom cria tags sem duplicar, resolve referência, confirma envio e fecha/reabre negócio', async ({ page }, info) => {
  test.skip(info.project.name !== 'computador', 'uma vez basta');
  const suffix = randomUUID().slice(0, 8);
  const fixture = {
    contact: randomUUID(), pipeline: randomUUID(), stage: randomUUID(), deal: randomUUID(),
    name: `Teste Operador ${suffix}`, title: `Negocio E2E ${suffix}`, tag: `TomE2E${suffix}`,
    phone: '+5500000000213', cards: [],
  };
  const db = (operation) => remote('operator', { E2E_ACCOUNT_ID: process.env.E2E_ACCOUNT_ID, E2E_FIXTURE: JSON.stringify(fixture), E2E_OPERATION: operation });
  const user = (content) => ({ role: 'user', content });
  const request = page.request;
  const proposal = async (...messages) => {
    const res = await request.post('/api/aglabs/assistant', { data: { messages } });
    expect(res.ok(), `prepare ${res.status()}`).toBe(true);
    const data = await res.json();
    if (data.operator?.id) fixture.cards.push(data.operator.id);
    return data;
  };
  const apply = (p, extras = {}) => request.post('/api/aglabs/assistant/apply', { data: { id: p.operator.id, action: p.actions[0], operator: p.operator, ...extras } });
  const undo = (p) => request.post('/api/aglabs/assistant/undo', { data: { id: p.operator.id, kind: 'deal_close' } });
  try {
    db('seed');
    await page.addInitScript(() => localStorage.setItem('aglabs-ui-mode', 'assistente'));
    await page.goto('/assistente');
    const input = page.getByRole('textbox', { name: /^Mensagem para / });
    await input.fill(`Crie a tag ${fixture.tag}`);
    const prepared = page.waitForResponse((r) => r.url().endsWith('/api/aglabs/assistant'));
    await page.getByRole('button', { name: 'Enviar', exact: true }).click();
    const first = await (await prepared).json();
    fixture.cards.push(first.operator.id);
    if (!first.operator.auto) await page.getByRole('button', { name: 'Salvar tag', exact: true }).click();
    await expect(page.getByText('Disponível', { exact: false }).last()).toBeVisible();
    const repeat = await proposal(user(`Crie a tag ${fixture.tag.toUpperCase()}`));
    expect((await apply(repeat)).ok()).toBe(true);
    expect(db('tags')).toBe('1');

    const send = await proposal(user(`Veja a ficha de ${fixture.name}`), user('Envie para ele: Seu pedido está pronto.'));
    expect(send.actions[0]).toMatchObject({ kind: 'send', contactId: fixture.contact, phone: fixture.phone });
    // Never confirm a provider send to this fixture. A forged card fails first.
    expect((await apply(send, { action: { ...send.actions[0], text: 'Adulterado' } })).status()).toBe(422);

    const closure = () => proposal(user(`Marque o negócio ${fixture.title} como ganho`));
    const stale = await closure();
    db('touch');
    expect((await apply(stale)).status()).toBe(422);
    const won = await closure();
    expect((await apply(won)).ok()).toBe(true);
    expect((await apply(won)).ok()).toBe(true);
    expect(JSON.parse(db('deal'))).toMatchObject({ status: 'won', closed_at: expect.any(String) });
    expect((await undo(won)).ok()).toBe(true);
    expect(JSON.parse(db('deal'))).toEqual({ status: 'open', closed_at: null });
    const lost = await proposal(user(`Marque o negócio da ${fixture.name} como perdido`));
    expect((await apply(lost)).ok()).toBe(true);
    expect(JSON.parse(db('deal')).status).toBe('lost');
    db('touch');
    expect((await undo(lost)).status()).toBe(409);
  } finally {
    db('cleanup');
  }
});
