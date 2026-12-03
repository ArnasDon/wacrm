import { describe, expect, it } from 'vitest';
import { isOnMeta, templateAsText } from './template-text';

// AG LABS: the template editor's preview and the Evolution sender share
// this function, so what the preview shows is what the customer gets.
describe('templateAsText', () => {
  it('turns buttons into numbered options and links into text', () => {
    const text = templateAsText(
      {
        header_type: 'text',
        header_content: 'Olá {{1}}',
        body_text: 'Seu horário é {{1}}.',
        footer_text: 'Barbearia Central',
        buttons: [
          { type: 'QUICK_REPLY', text: 'Confirmar' },
          { type: 'QUICK_REPLY', text: 'Remarcar' },
          { type: 'URL', text: 'Ver mapa', url: 'https://maps.example/x' },
        ],
      },
      { body: ['amanhã 10h'], headerText: 'Ana' },
    );
    expect(text).toBe(
      '*Olá Ana*\n\nSeu horário é amanhã 10h.\n\nVer mapa: https://maps.example/x\n\n1️⃣ Confirmar\n2️⃣ Remarcar\n\n_Barbearia Central_',
    );
  });
});

describe('isOnMeta', () => {
  it('tells Meta templates from ones saved only in the CRM', () => {
    expect(isOnMeta({ meta_template_id: '123456789' })).toBe(true);
    expect(isOnMeta({ meta_template_id: 'evo-3f2a' })).toBe(false);
    expect(isOnMeta({ meta_template_id: null })).toBe(false);
  });
});

