/**
 * AG LABS: names are typed freely and kept in Meta's format —
 * "Confirmação do Pedido" becomes "confirmacao_do_pedido".
 */
export function templateNameFromInput(value: string): string {
  return value
    .normalize('NFD')
    .replace(/\p{M}/gu, '')
    .toLowerCase()
    .replace(/[\s-]+/g, '_')
    .replace(/[^a-z0-9_]/g, '')
    .slice(0, 512);
}
