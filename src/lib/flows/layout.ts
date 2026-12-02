/**
 * Dagre-based auto-layout for the flow canvas.
 *
 * The canvas reads `flow_nodes.position_x` / `position_y` (added in
 * migration 010 as `INTEGER NOT NULL DEFAULT 0` — reserved precisely
 * for this view). Brand-new flows and every flow authored before the
 * canvas shipped have all-zero positions, which would render as a
 * single overlapping pile at the origin. This module computes
 * reasonable starting positions in those cases.
 *
 * Why dagre over a hand-rolled BFS layout: branches with multiple
 * outgoing edges (send_buttons, condition, send_list) need horizontal
 * spread to be readable, and dagre's `rank`+`order` pass handles edge
 * crossings far better than anything we'd write by hand. ~30 KB gz
 * for the standalone wrapper, but the canvas already pulls in
 * @xyflow/react so this is incremental.
 *
 * What we do NOT do here: re-layout on every edit. The canvas
 * persists the user's drag positions, and we only ever auto-layout
 * once when `shouldAutoLayout()` returns true. Otherwise a user who
 * carefully arranged a flow would have their work overwritten on
 * reload.
 */

import Dagre from "@dagrejs/dagre";

export interface LayoutNode {
  id: string;
  /** Optional measured size — falls back to defaults if not provided. */
  width?: number;
  height?: number;
}

export interface LayoutEdge {
  source: string;
  target: string;
}

export interface LayoutPosition {
  x: number;
  y: number;
}

export interface LayoutOptions {
  /** Top-to-bottom is the natural reading order for conversation flows. */
  direction?: "TB" | "LR";
  /** Gap between rows (TB) / columns (LR). */
  rankSep?: number;
  /** Gap between sibling nodes within the same rank. */
  nodeSep?: number;
  /** Default node width when a node's width isn't measured yet. */
  defaultWidth?: number;
  /** Default node height when a node's height isn't measured yet. */
  defaultHeight?: number;
}

const DEFAULTS: Required<LayoutOptions> = {
  direction: "TB",
  rankSep: 80,
  nodeSep: 60,
  defaultWidth: 240,
  defaultHeight: 90,
};

/**
 * True iff every node sits at the origin — the signal that no human
 * has positioned this flow yet and auto-layout is safe to run.
 *
 * Why `every`, not `some`: a partially-laid-out flow (some nodes at
 * 0,0, others positioned) is almost certainly mid-edit. Re-running
 * dagre would shuffle the positioned ones the user already chose.
 * Better to leave the new nodes at 0,0 and let the user drag them.
 */
export function shouldAutoLayout(
  nodes: Array<{ position_x?: number | null; position_y?: number | null }>,
): boolean {
  if (nodes.length === 0) return false;
  return nodes.every(
    (n) => (n.position_x ?? 0) === 0 && (n.position_y ?? 0) === 0,
  );
}

/**
 * Compute positions for every node id. Returns a map keyed by node
 * id; consumers merge it into their React-Flow nodes array. The
 * returned coordinates are the TOP-LEFT corner (matches React-Flow's
 * coordinate space — dagre internally tracks centers, we translate).
 */
export function autoLayout(
  nodes: LayoutNode[],
  edges: LayoutEdge[],
  options: LayoutOptions = {},
): Map<string, LayoutPosition> {
  const opts = { ...DEFAULTS, ...options };
  const g = new Dagre.graphlib.Graph().setDefaultEdgeLabel(() => ({}));
  g.setGraph({
    rankdir: opts.direction,
    ranksep: opts.rankSep,
    nodesep: opts.nodeSep,
  });

  for (const n of nodes) {
    g.setNode(n.id, {
      width: n.width ?? opts.defaultWidth,
      height: n.height ?? opts.defaultHeight,
    });
  }
  for (const e of edges) {
    // Dagre tolerates edges to/from non-existent nodes by inserting
    // them as zero-size — that would silently warp the layout. Skip
    // dangling edges instead; the canvas's edge derivation already
    // filters them but defending here keeps this helper standalone.
    if (g.node(e.source) && g.node(e.target)) {
      g.setEdge(e.source, e.target);
    }
  }

  Dagre.layout(g);

  const positions = new Map<string, LayoutPosition>();
  for (const n of nodes) {
    const laid = g.node(n.id);
    if (!laid) continue;
    // Dagre returns the center; React-Flow wants the top-left.
    positions.set(n.id, {
      x: laid.x - (n.width ?? opts.defaultWidth) / 2,
      y: laid.y - (n.height ?? opts.defaultHeight) / 2,
    });
  }
  if (opts.direction === "TB") {
    orderBranches(nodes, edges, positions, opts.defaultWidth, opts.defaultHeight);
  }
  return positions;
}

/**
 * AG LABS: dagre only minimises crossings, so a menu's branches can come
 * out right-to-left (option 3, 2, 1) under buttons listed 1, 2, 3. For
 * each node with several outgoing edges (given in slot order), when every
 * target sits on the same row, has this node as its only parent and owns
 * a subtree nothing else reaches (no node in it has a parent outside it;
 * a node several branches lead to, like a shared "Fim", stays in place),
 * the subtrees are laid side by side in slot order within the span dagre
 * gave them. Shared or looping branches keep dagre's placement, and so
 * does any reorder that would land on a node outside the menu.
 */
function orderBranches(
  nodes: LayoutNode[],
  edges: LayoutEdge[],
  positions: Map<string, LayoutPosition>,
  defaultWidth: number,
  defaultHeight: number,
): void {
  const width = new Map(nodes.map((n) => [n.id, n.width ?? defaultWidth]));
  const height = new Map(nodes.map((n) => [n.id, n.height ?? defaultHeight]));
  // Nodes of different heights on one dagre rank share a center, not a top.
  const centerY = (id: string) => positions.get(id)!.y + height.get(id)! / 2;
  const children = new Map<string, string[]>();
  const parents = new Map<string, Set<string>>();
  for (const e of edges) {
    if (!positions.has(e.source) || !positions.has(e.target) || e.source === e.target) continue;
    const kids = children.get(e.source) ?? [];
    if (!kids.includes(e.target)) kids.push(e.target);
    children.set(e.source, kids);
    const ps = parents.get(e.target) ?? new Set<string>();
    ps.add(e.source);
    parents.set(e.target, ps);
  }

  const subtree = (root: string): Set<string> => {
    const seen = new Set<string>();
    const stack = [root];
    while (stack.length) {
      const id = stack.pop()!;
      if (seen.has(id)) continue;
      seen.add(id);
      for (const next of children.get(id) ?? []) stack.push(next);
    }
    return seen;
  };

  // Top to bottom, so a reordered branch carries its own sub-branches,
  // which are then ordered in turn.
  const sources = [...children.keys()]
    .filter((id) => (children.get(id)?.length ?? 0) > 1)
    .sort((a, b) => positions.get(a)!.y - positions.get(b)!.y);

  for (const source of sources) {
    const kids = children.get(source)!;
    const row = centerY(kids[0]);
    if (kids.some((k) => Math.abs(centerY(k) - row) > 1 || parents.get(k)?.size !== 1)) continue;
    // A node reached from more than one branch (the usual shared "Fim")
    // belongs to none of them and stays where dagre put it; the rest of
    // each branch moves as a block.
    const reach = kids.map(subtree);
    const count = new Map<string, number>();
    for (const tree of reach) for (const id of tree) count.set(id, (count.get(id) ?? 0) + 1);
    if (reach.some((tree) => tree.has(source))) continue;
    const trees = reach.map((tree) => new Set([...tree].filter((id) => count.get(id) === 1)));
    if (trees.some((tree, i) => !tree.has(kids[i]))) continue;
    const all = new Set<string>(trees.flatMap((tree) => [...tree]));
    // Each branch must be fed only from inside itself (its root from the
    // menu): a node joined by an outside node is shared after all.
    const selfContained = trees.every((tree, i) =>
      [...tree].every((id) =>
        [...(parents.get(id) ?? [])].every((p) => tree.has(p) || (id === kids[i] && p === source)),
      ),
    );
    if (!selfContained) continue;

    const extent = trees.map((tree) => {
      let min = Infinity;
      let max = -Infinity;
      for (const id of tree) {
        const x = positions.get(id)!.x;
        min = Math.min(min, x);
        max = Math.max(max, x + width.get(id)!);
      }
      return { min, max };
    });
    const current = kids.map((_, i) => i).sort((a, b) => extent[a].min - extent[b].min);
    if (current.every((k, i) => k === i)) continue;

    // Same overall span and the same average gap dagre left between them.
    const start = extent[current[0]].min;
    const used = extent.reduce((sum, e) => sum + (e.max - e.min), 0);
    const span = Math.max(...extent.map((e) => e.max)) - start;
    const gap = kids.length > 1 ? Math.max(0, (span - used) / (kids.length - 1)) : 0;
    const moved = new Map<string, LayoutPosition>();
    let cursor = start;
    trees.forEach((tree, i) => {
      const dx = cursor - extent[i].min;
      for (const id of tree) {
        const p = positions.get(id)!;
        moved.set(id, { x: p.x + dx, y: p.y });
      }
      cursor += extent[i].max - extent[i].min + gap;
    });

    // Dagre may have placed an unrelated node inside the menu's span; if
    // the new order would land on one, keep dagre's layout.
    const overlaps = [...moved].some(([id, p]) =>
      [...positions].some(([other, q]) => {
        if (all.has(other)) return false;
        return (
          p.x < q.x + width.get(other)! &&
          q.x < p.x + width.get(id)! &&
          p.y < q.y + height.get(other)! &&
          q.y < p.y + height.get(id)!
        );
      }),
    );
    if (overlaps) continue;
    for (const [id, p] of moved) positions.set(id, p);
  }
}
