import { describe, expect, it } from "vitest";
import { DEFAULT_LOOK, SHAPES, normalizeLook, roundedPolygon, shapeDef } from "./look";

describe("normalizeLook", () => {
  it("keeps a valid look", () => {
    const look = { name: "Lia", shape: "cloud", eyes: "happy", color: "#EC4899" };
    expect(normalizeLook(look)).toEqual(look);
  });

  it("resets anything invalid to the default", () => {
    expect(normalizeLook({ name: "  ", shape: "blob", eyes: "x", color: "red" })).toEqual(DEFAULT_LOOK);
    expect(normalizeLook(null)).toEqual(DEFAULT_LOOK);
  });

  it("trims and caps the name", () => {
    expect(normalizeLook({ name: "  " + "a".repeat(40) }).name).toHaveLength(24);
  });
});

describe("shapes", () => {
  it("has a path for every shape and falls back to the first", () => {
    for (const s of SHAPES) expect(s.d).toMatch(/^M.*Z$/);
    expect(shapeDef("nope").id).toBe(SHAPES[0].id);
  });

  it("rounds every corner of a polygon", () => {
    const d = roundedPolygon([[0, 0], [10, 0], [10, 10]], 2);
    expect(d.match(/Q/g)).toHaveLength(3);
    expect(d.endsWith("Z")).toBe(true);
  });
});
