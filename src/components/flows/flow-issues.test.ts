// El validador habla en inglés y para él mismo: la pantalla dice cada problema
// por su código y nunca enseña su texto.
import { describe, expect, it } from 'vitest';

import en from '../../../messages/en.json';
import es from '../../../messages/es.json';
import ko from '../../../messages/ko.json';
import { validateFlowForActivation } from '@/lib/flows/validate';
import { cycleIssues } from './cycles';
import { flowIssueCode, flowIssueText, type FlowIssue, type FlowIssueCode } from './flow-issues';
import type { BuilderNode } from './shared';

const bad = (node_type: BuilderNode['node_type'], config: Record<string, unknown> = {}, key: string = node_type): BuilderNode => ({
  node_key: key, node_type, config,
});

/** A flow with something wrong in every kind of node. */
const nodes: BuilderNode[] = [
  bad('start', {}),
  bad('send_message', { text: '', next_node_key: 'ghost' }),
  bad('send_media', { media_type: 'sticker', media_url: '', caption: 'x'.repeat(2000) }),
  bad('send_buttons', { text: '', buttons: [{ reply_id: '', title: '', next_node_key: '' }, { reply_id: 'a', title: 'x'.repeat(40), next_node_key: 'ghost' }, { reply_id: 'a', title: 'ok', next_node_key: 'x' }, { reply_id: 'd', title: 'd', next_node_key: 'x' }] }),
  bad('send_list', { text: '', button_label: '', sections: [{ rows: [{ reply_id: '', title: '', next_node_key: '' }, { reply_id: 'r', title: 'x'.repeat(60), description: 'y'.repeat(200), next_node_key: 'ghost' }, { reply_id: 'r', title: 't', next_node_key: 'x' }] }] }),
  bad('send_list', { text: 't', button_label: 'b', sections: [] }, 'empty_list'),
  bad('collect_input', { prompt_text: '', var_key: '', next_node_key: '' }),
  bad('collect_input', { prompt_text: 'q', var_key: '1bad', next_node_key: 'ghost' }, 'ask2'),
  bad('condition', { subject: '', subject_key: '', operator: '', true_next: '', false_next: 'ghost' }),
  bad('condition', { subject: 'var', subject_key: 'a', operator: 'equals', value: '', true_next: 'x', false_next: 'x' }, 'cond2'),
  bad('set_tag', { mode: '', tag_id: '', next_node_key: '' }),
  bad('set_tag', { mode: 'add', tag_id: 't', next_node_key: 'ghost' }, 'tag2'),
  bad('handoff', {}),
  bad('end', {}),
  bad('mystery' as BuilderNode['node_type'], {}),
  bad('send_message', { text: 'x', next_node_key: 'x' }, 'dup'),
  bad('send_message', { text: 'x', next_node_key: 'x' }, 'dup'),
];

const issuesFor = (flowNodes: BuilderNode[], over: Record<string, unknown> = {}): FlowIssue[] => [
  ...validateFlowForActivation(
    { name: '', trigger_type: 'keyword', trigger_config: { keywords: [] }, entry_node_id: null, ...over } as never,
    flowNodes,
  ),
  ...cycleIssues(flowNodes),
];

describe('texto de los problemas de un flujo', () => {
  const all = [
    ...issuesFor(nodes),
    ...issuesFor([bad('end', {})], { name: 'x', trigger_config: { keywords: ['a', ' '] }, entry_node_id: 'ghost' }),
    ...issuesFor([], { name: 'x', trigger_type: 'manual', trigger_config: {}, entry_node_id: null }),
    ...issuesFor([bad('start', { next_node_key: 'a' }, 'start'), bad('end', {}, 'orphan')], { name: 'x', trigger_type: 'manual', trigger_config: {}, entry_node_id: 'start' }),
  ];

  it('prueba bastantes problemas distintos', () => {
    expect(new Set(all.map((i) => i.message.replace(/"[^"]*"|\d+/g, '#'))).size).toBeGreaterThan(35);
  });

  it.each([...new Set(all.map((i) => i.message))])('«%s» tiene su código', (message) => {
    const issue = all.find((i) => i.message === message)!;
    const { code } = flowIssueCode(issue);
    // El tipo de nodo desconocido y los casos que no se pueden dar desde la
    // pantalla pueden caer en el genérico; lo demás, no.
    expect(code, message).not.toBe('generic');
  });

  it('todos los códigos tienen texto en español, inglés y coreano', () => {
    const codes = [...new Set(all.map((i) => flowIssueCode(i).code))] as FlowIssueCode[];
    for (const [name, messages] of [['es', es], ['en', en], ['ko', ko]] as const) {
      const table = (messages as unknown as { Flows: { issues: Record<string, string> } }).Flows.issues;
      expect(codes.filter((code) => !table[code]), name).toEqual([]);
      expect(Object.keys(table).sort(), name).toEqual(Object.keys((es as unknown as { Flows: { issues: Record<string, string> } }).Flows.issues).sort());
    }
  });

  it('la frase sale con sus números y sin el texto del validador', () => {
    const t = (key: string, values: Record<string, string | number> = {}) =>
      `${key}:${Object.entries(values).map(([k, v]) => `${k}=${v}`).join(',')}`;
    const issue = all.find((i) => /^Button 2 title is over/.test(i.message))!;
    expect(flowIssueText(issue, t)).toBe('itemTitleTooLong:n=2,max=20');
    const loop = cycleIssues([bad('send_message', { next_node_key: 'b' }, 'a'), bad('send_message', { next_node_key: 'a' }, 'b')])[0];
    expect(flowIssueText(loop, t)).toBe('cycle:nodes=a → b');
  });
});
