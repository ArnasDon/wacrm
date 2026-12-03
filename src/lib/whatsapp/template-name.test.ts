import { describe, expect, it } from 'vitest';
import { templateNameFromInput } from './template-name';

describe('templateNameFromInput', () => {
  it("keeps Meta's format while the user types freely", () => {
    expect(templateNameFromInput('Confirmação do Pedido')).toBe('confirmacao_do_pedido');
    expect(templateNameFromInput('Promo Black-Friday 2026!')).toBe('promo_black_friday_2026');
    expect(templateNameFromInput('lembrete ')).toBe('lembrete_');
    expect(templateNameFromInput('já_existe_ok')).toBe('ja_existe_ok');
  });
});
