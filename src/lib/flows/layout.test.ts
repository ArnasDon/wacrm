import { describe, it, expect } from "vitest";
import { autoLayout, shouldAutoLayout } from "./layout";

describe("shouldAutoLayout", () => {
  it("returns false for an empty list", () => {
    expect(shouldAutoLayout([])).toBe(false);
  });

  it("returns true when every node sits at 0,0", () => {
    expect(
      shouldAutoLayout([
        { position_x: 0, position_y: 0 },
        { position_x: 0, position_y: 0 },
      ]),
    ).toBe(true);
  });

  it("treats null / undefined positions as 0,0", () => {
    expect(
      shouldAutoLayout([
        { position_x: null, position_y: null },
        {},
      ]),
    ).toBe(true);
  });

  it("returns false if any node has a non-zero position (mid-edit guard)", () => {
    expect(
      shouldAutoLayout([
        { position_x: 0, position_y: 0 },
        { position_x: 200, position_y: 50 },
      ]),
    ).toBe(false);
  });
});

describe("autoLayout", () => {
  it("returns a position for every input node", () => {
    const positions = autoLayout(
      [
        { id: "a" },
        { id: "b" },
        { id: "c" },
      ],
      [
        { source: "a", target: "b" },
        { source: "b", target: "c" },
      ],
    );
    expect(positions.size).toBe(3);
    expect(positions.has("a")).toBe(true);
    expect(positions.has("b")).toBe(true);
    expect(positions.has("c")).toBe(true);
  });

  it("lays a linear chain top-to-bottom by default", () => {
    const positions = autoLayout(
      [
        { id: "a" },
        { id: "b" },
        { id: "c" },
      ],
      [
        { source: "a", target: "b" },
        { source: "b", target: "c" },
      ],
    );
    const a = positions.get("a")!;
    const b = positions.get("b")!;
    const c = positions.get("c")!;
    // TB direction => y increases down the chain.
    expect(a.y).toBeLessThan(b.y);
    expect(b.y).toBeLessThan(c.y);
  });

  it("spreads branch targets horizontally on the same rank", () => {
    const positions = autoLayout(
      [
        { id: "root" },
        { id: "left" },
        { id: "right" },
      ],
      [
        { source: "root", target: "left" },
        { source: "root", target: "right" },
      ],
    );
    const left = positions.get("left")!;
    const right = positions.get("right")!;
    // Same rank => same y; different positions horizontally.
    expect(left.y).toBe(right.y);
    expect(left.x).not.toBe(right.x);
  });

  it("ignores edges whose endpoints aren't in the node list", () => {
    // Defensive — the canvas filters dangling edges but the helper
    // shouldn't blow up if a stale edge slips through.
    const positions = autoLayout(
      [{ id: "only" }],
      [
        { source: "only", target: "ghost" },
        { source: "phantom", target: "only" },
      ],
    );
    expect(positions.size).toBe(1);
    expect(positions.get("only")).toBeDefined();
  });

  it("respects custom node widths when computing positions", () => {
    const narrow = autoLayout(
      [
        { id: "a", width: 100, height: 50 },
        { id: "b", width: 100, height: 50 },
      ],
      [{ source: "a", target: "b" }],
    );
    const wide = autoLayout(
      [
        { id: "a", width: 400, height: 50 },
        { id: "b", width: 400, height: 50 },
      ],
      [{ source: "a", target: "b" }],
    );
    // Wider nodes don't shift vertical spacing on a single chain
    // (rank gap is fixed) but they DO offset x to keep nodes centered.
    expect(narrow.get("a")!.y).toBe(wide.get("a")!.y);
  });

  it("lays a menu's branches left to right in button order", () => {
    // The shape the assistant drafts: a menu with three options, each a
    // reply followed by its own ending.
    const ids = ["start", "menu", "o1", "o2", "o3", "e1", "e2", "e3"];
    const positions = autoLayout(
      ids.map((id) => ({ id })),
      [
        { source: "start", target: "menu" },
        { source: "menu", target: "o1" },
        { source: "menu", target: "o2" },
        { source: "menu", target: "o3" },
        { source: "o1", target: "e1" },
        { source: "o2", target: "e2" },
        { source: "o3", target: "e3" },
      ],
    );
    const x = (id: string) => positions.get(id)!.x;
    expect(x("o1")).toBeLessThan(x("o2"));
    expect(x("o2")).toBeLessThan(x("o3"));
    // Each ending stays under its own reply.
    expect(x("e1")).toBe(x("o1"));
    expect(x("e3")).toBe(x("o3"));
    // No overlap: a full node width plus a gap between neighbours.
    expect(x("o2") - x("o1")).toBeGreaterThanOrEqual(240);
  });

  it("keeps dagre's placement when branches meet again", () => {
    const positions = autoLayout(
      ["menu", "a", "b", "end"].map((id) => ({ id })),
      [
        { source: "menu", target: "a" },
        { source: "menu", target: "b" },
        { source: "a", target: "end" },
        { source: "b", target: "end" },
      ],
    );
    expect(positions.size).toBe(4);
  });

  it("keeps dagre's placement when a branch is joined from outside the menu", () => {
    // Tor's case: start → menu and other; menu → end and reply (in that
    // order); reply and other → final. The reply branch is fed from
    // outside, so reordering would push "end" onto "other".
    const nodes = ["start", "menu", "other", "end", "reply", "final"].map((id) => ({ id }));
    const edges = [
      { source: "start", target: "menu" },
      { source: "start", target: "other" },
      { source: "menu", target: "end" },
      { source: "menu", target: "reply" },
      { source: "reply", target: "final" },
      { source: "other", target: "final" },
    ];
    const positions = autoLayout(nodes, edges);
    const boxes = [...positions].map(([id, p]) => ({ id, ...p }));
    for (const a of boxes) {
      for (const b of boxes) {
        if (a.id >= b.id) continue;
        const apart = Math.abs(a.x - b.x) >= 240 || Math.abs(a.y - b.y) >= 80;
        expect(apart, `${a.id} overlaps ${b.id}`).toBe(true);
      }
    }
  });

  it("orders branches whose roots have different heights", () => {
    // A taller submenu between two short replies: dagre aligns centers,
    // so the tops differ but they are still one row.
    const positions = autoLayout(
      [
        { id: "menu", width: 240, height: 90 },
        { id: "o1", width: 240, height: 90 },
        { id: "o2", width: 240, height: 157 },
        { id: "o3", width: 240, height: 90 },
      ],
      [
        { source: "menu", target: "o1" },
        { source: "menu", target: "o2" },
        { source: "menu", target: "o3" },
      ],
    );
    const x = (id: string) => positions.get(id)!.x;
    expect(x("o1")).toBeLessThan(x("o2"));
    expect(x("o2")).toBeLessThan(x("o3"));
  });

  it("orders a menu whose replies end in one shared node", () => {
    // The FAQ template: a list of four topics, three replies that all go
    // to one "Fim", and a handoff. Dagre puts them right to left.
    const ids = ["start", "list", "hours", "pricing", "refunds", "human", "end"];
    const positions = autoLayout(
      ids.map((id) => ({ id })),
      [
        { source: "start", target: "list" },
        { source: "list", target: "hours" },
        { source: "list", target: "pricing" },
        { source: "list", target: "refunds" },
        { source: "list", target: "human" },
        { source: "hours", target: "end" },
        { source: "pricing", target: "end" },
        { source: "refunds", target: "end" },
      ],
    );
    const x = (id: string) => positions.get(id)!.x;
    expect(x("hours")).toBeLessThan(x("pricing"));
    expect(x("pricing")).toBeLessThan(x("refunds"));
    expect(x("refunds")).toBeLessThan(x("human"));
    const boxes = [...positions].map(([id, p]) => ({ id, ...p }));
    for (const a of boxes) {
      for (const b of boxes) {
        if (a.id >= b.id) continue;
        const apart = Math.abs(a.x - b.x) >= 240 || Math.abs(a.y - b.y) >= 80;
        expect(apart, `${a.id} overlaps ${b.id}`).toBe(true);
      }
    }
  });
});
