import { deriveCanvasEdges } from "@/lib/flows/edges";
import type { BuilderNode } from "./shared";
import type { FlowIssue } from "./flow-issues";

/** Nodes that stop and wait for the customer: a loop through one of them is
 *  a menu, not a runaway. */
const WAITS_FOR_REPLY = new Set(["send_buttons", "send_list", "collect_input"]);

/**
 * Loops that never wait for the customer would send messages over and over to
 * one person. Returns one issue per loop, on its first node. The server runs
 * its own check; this one is what the editor shows before activating (COV-001).
 */
export function cycleIssues(nodes: BuilderNode[]): FlowIssue[] {
  const running = new Set(nodes.filter((n) => !WAITS_FOR_REPLY.has(n.node_type)).map((n) => n.node_key));
  const next = new Map<string, string[]>();
  for (const edge of deriveCanvasEdges(nodes)) {
    if (!running.has(edge.source) || !running.has(edge.target)) continue;
    next.set(edge.source, [...(next.get(edge.source) ?? []), edge.target]);
  }

  // Tarjan's strongly connected components over the nodes that do not wait.
  let counter = 0;
  const index = new Map<string, number>();
  const low = new Map<string, number>();
  const onStack = new Set<string>();
  const stack: string[] = [];
  const loops: string[][] = [];
  const visit = (key: string) => {
    index.set(key, counter);
    low.set(key, counter);
    counter += 1;
    stack.push(key);
    onStack.add(key);
    for (const target of next.get(key) ?? []) {
      if (!index.has(target)) {
        visit(target);
        low.set(key, Math.min(low.get(key)!, low.get(target)!));
      } else if (onStack.has(target)) {
        low.set(key, Math.min(low.get(key)!, index.get(target)!));
      }
    }
    if (low.get(key) === index.get(key)) {
      const group: string[] = [];
      let member: string;
      do {
        member = stack.pop()!;
        onStack.delete(member);
        group.push(member);
      } while (member !== key);
      if (group.length > 1 || (next.get(key) ?? []).includes(key)) loops.push(group);
    }
  };
  for (const key of running) if (!index.has(key)) visit(key);

  const order = new Map(nodes.map((n, i) => [n.node_key, i]));
  return loops.map((group) => {
    const keys = group.sort((a, b) => order.get(a)! - order.get(b)!);
    return {
      severity: "error" as const,
      scope: "node" as const,
      node_key: keys[0],
      field: "next_node_key",
      message: `Loop without a reply: ${keys.join(" → ")}`,
      code: "cycle" as const,
      params: { nodes: keys.join(" → ") },
    };
  });
}
