import { describe, expect, it } from 'vitest';
import { isLocalTemplateId, localTemplateId, templateAsText } from './template';

describe('templateAsText', () => {
  it('renders header, body, links and footer', () => {
    const text = templateAsText(
      {
        header_type: 'text',
        header_content: 'Pedido {{1}}',
        body_text: 'Olá {{1}}, seu pedido saiu.',
        footer_text: 'Loja AG',
        buttons: [
          { type: 'URL', text: 'Rastrear', url: 'https://loja.com/r/{{1}}' },
          { type: 'PHONE_NUMBER', text: 'Ligar', phone_number: '+5511999990000' },
          { type: 'COPY_CODE', text: 'Cupom', example: 'AG10' },
        ],
      },
      { body: ['Ana'], headerText: '123', buttonParams: { 0: 'XYZ' } }
    );
    expect(text).toBe(
      [
        '*Pedido 123*',
        'Olá Ana, seu pedido saiu.',
        'Rastrear: https://loja.com/r/XYZ',
        'Ligar: +5511999990000',
        'Cupom: AG10',
        '_Loja AG_',
      ].join('\n\n')
    );
  });

  it('turns quick replies into a numbered menu', () => {
    const text = templateAsText({
      body_text: 'Confirma o horário?',
      buttons: [
        { type: 'QUICK_REPLY', text: 'Sim' },
        { type: 'QUICK_REPLY', text: 'Não' },
      ],
    });
    expect(text).toContain('Confirma o horário?');
    expect(text).toContain('1️⃣ Sim');
    expect(text).toContain('2️⃣ Não');
  });

  it('keeps a placeholder visible when a value is missing', () => {
    expect(templateAsText({ body_text: 'Oi {{1}} e {{2}}' }, { body: ['Ana'] })).toBe(
      'Oi Ana e {{2}}'
    );
  });
});

describe('local template ids', () => {
  it('marks templates created on Evolution accounts', () => {
    expect(isLocalTemplateId(localTemplateId())).toBe(true);
    expect(isLocalTemplateId('1234567890')).toBe(false);
    expect(isLocalTemplateId(null)).toBe(false);
  });
});
