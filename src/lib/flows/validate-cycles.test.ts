import { describe, expect, it } from 'vitest';

import { cycleIssues } from './validate';

type BuilderNode = Parameters<typeof cycleIssues>[0][number];
const msg = (key: string, next: string): BuilderNode => ({ node_key: key, node_type: 'send_message', config: { text: 'x', next_node_key: next } });
const menu = (key: string, targets: string[]): BuilderNode => ({
  node_key: key,
  node_type: 'send_buttons',
  config: { text: 'x', buttons: targets.map((t, i) => ({ reply_id: `b${i}`, title: `B${i}`, next_node_key: t })) },
});
const end = (key: string): BuilderNode => ({ node_key: key, node_type: 'end', config: {} });

describe('bucles que no esperan al cliente', () => {
  it('un mensaje que lleva a otro y vuelve al primero es un error', () => {
    const issues = cycleIssues([msg('a', 'b'), msg('b', 'a')]);
    expect(issues).toHaveLength(1);
    expect(issues[0]).toMatchObject({ severity: 'error', scope: 'node', node_key: 'a', code: 'cycle', params: { nodes: 'a → b' } });
  });

  it('un mensaje que se apunta a sí mismo también', () => {
    expect(cycleIssues([msg('a', 'a')])).toHaveLength(1);
  });

  it('un menú que vuelve a sí mismo sigue siendo válido: espera la respuesta', () => {
    expect(cycleIssues([menu('m', ['m', 'f']), end('f')])).toEqual([]);
  });

  it('el bucle que pasa por una lista, un menú o una pregunta es válido', () => {
    const ask: BuilderNode = { node_key: 'q', node_type: 'collect_input', config: { prompt_text: '?', var_key: 'a', next_node_key: 'a' } };
    expect(cycleIssues([msg('a', 'q'), ask])).toEqual([]);
    expect(cycleIssues([msg('a', 'm'), menu('m', ['a'])])).toEqual([]);
  });

  it('un tramo sin espera dentro de un bucle con menú sigue siendo válido', () => {
    expect(cycleIssues([menu('m', ['a']), msg('a', 'b'), msg('b', 'm')])).toEqual([]);
  });

  it('dos bucles distintos dan dos avisos y uno sin cola no se mezcla', () => {
    const nodes = [msg('a', 'b'), msg('b', 'a'), msg('c', 'd'), msg('d', 'c'), msg('e', 'a')];
    const issues = cycleIssues(nodes);
    expect(issues.map((i) => i.params?.nodes).sort()).toEqual(['a → b', 'c → d']);
  });

  it('un flujo en línea recta no tiene bucles', () => {
    expect(cycleIssues([msg('a', 'b'), msg('b', 'c'), end('c')])).toEqual([]);
  });

  it('una condición que vuelve atrás sin esperar es un error', () => {
    const cond: BuilderNode = { node_key: 'c', node_type: 'condition', config: { subject: 'tag', subject_key: 't', operator: 'present', true_next: 'a', false_next: 'z' } };
    expect(cycleIssues([msg('a', 'c'), cond, end('z')])).toHaveLength(1);
  });
});
