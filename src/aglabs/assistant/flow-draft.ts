import type { FlowTemplateNode } from "@/lib/flows/templates";
import { validateFlowForActivation } from "@/lib/flows/validate";

function record(value: unknown): Record<string, unknown> | null {
  return value && typeof value === "object" && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : null;
}

function text(value: unknown, max: number): string | null {
  if (typeof value !== "string") return null;
  const trimmed = value.trim();
  return trimmed && trimmed.length <= max ? trimmed : null;
}

/** Translate a bounded menu proposal into the existing builder's node format.
 * Model output cannot supply a graph, triggering keywords, contact IDs, or status. */
export function buildFlowDraft(value: unknown) {
  const data = record(value);
  const name = text(data?.name, 80);
  const greeting = text(data?.greeting, 1024);
  const options = data?.options;
  if (!name || !greeting || !Array.isArray(options) || options.length < 1 || options.length > 3) {
    return null;
  }

  const labels = new Set<string>();
  const buttons: { reply_id: string; title: string; next_node_key: string }[] = [];
  const branches: FlowTemplateNode[] = [];
  for (const [i, raw] of options.entries()) {
    const option = record(raw);
    const title = text(option?.label, 20);
    const reply = text(option?.reply, 4096);
    const destination = option?.destination;
    if (!title || !reply || (destination !== "end" && destination !== "handoff")) return null;
    const labelKey = title.normalize("NFKC").toLocaleLowerCase("pt-BR").replace(/\s+/g, " ");
    if (labels.has(labelKey)) return null;
    labels.add(labelKey);

    const key = `option_${i + 1}`;
    buttons.push({ reply_id: key, title, next_node_key: key });
    branches.push({ node_key: key, node_type: "send_message", config: { text: reply, next_node_key: `${key}_done` } });
    branches.push({ node_key: `${key}_done`, node_type: destination, config: {} });
  }

  const flow = { name, status: "draft", trigger_type: "manual", trigger_config: {}, entry_node_id: "start" } as const;
  const nodes: FlowTemplateNode[] = [
    { node_key: "start", node_type: "start", config: { next_node_key: "menu" } },
    { node_key: "menu", node_type: "send_buttons", config: { text: greeting, buttons } },
    ...branches,
  ];
  const problems = validateFlowForActivation(flow, nodes.map(({ config, ...node }) => ({ ...node, config: { ...config } })));
  return problems.some((problem) => problem.severity === "error") ? null : { flow, nodes };
}
