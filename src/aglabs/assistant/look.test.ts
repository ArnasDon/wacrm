import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { DEFAULT_AGENT_LOOK, DEFAULT_LOOK, EYES, SHAPES, normalizeLook } from "./look";
import { EYE_IDS, FACES, HOVER_FACE, PLUSH_FILES, SHAPE_PATHS } from "./avatar-data";
import { tintRamp, tintTable } from "./plush";

describe("normalizeLook", () => {
  it("keeps a valid look", () => {
    const look = { name: "Lia", shape: "cloud", eyes: "happy", color: "#EC4899", finish: "flat" } as const;
    expect(normalizeLook(look)).toEqual(look);
  });

  it("resets anything invalid to the default", () => {
    expect(normalizeLook({ name: "  ", shape: "star", eyes: "dots", color: "red", finish: "fur" })).toEqual(DEFAULT_LOOK);
    expect(normalizeLook({ shape: "toString" }).shape).toBe(DEFAULT_LOOK.shape);
    expect(normalizeLook(null)).toEqual(DEFAULT_LOOK);
  });

  it("moves retired faces to the twin that now holds them as its hover pose", () => {
    expect(normalizeLook({ eyes: "neutral" }).eyes).toBe("oval");
    expect(normalizeLook({ eyes: "proud" }).eyes).toBe("happy");
    expect(normalizeLook({ eyes: "angry" }).eyes).toBe("laugh");
    expect(normalizeLook({ eyes: "scared" }).eyes).toBe("wide");
    expect(normalizeLook({ eyes: "hasOwnProperty" }).eyes).toBe(DEFAULT_LOOK.eyes);
  });

  it("trims and caps the name", () => {
    expect(normalizeLook({ name: "  " + "a".repeat(40) }).name).toHaveLength(24);
  });

  it("resets to the given defaults, e.g. the customer-service agent's", () => {
    expect(normalizeLook(null, DEFAULT_AGENT_LOOK)).toEqual(DEFAULT_AGENT_LOOK);
    expect(normalizeLook({ name: "Bia", finish: "fur" }, DEFAULT_AGENT_LOOK)).toEqual({ ...DEFAULT_AGENT_LOOK, name: "Bia" });
    expect(normalizeLook({ finish: "flat" }, DEFAULT_AGENT_LOOK).finish).toBe("flat");
  });
});

describe("the customer-service agent's look in the database (9012)", () => {
  const sql = readFileSync(join(process.cwd(), "supabase", "migrations", "9012_aglabs_agent_look.sql"), "utf8");
  const listed = (column: string) =>
    [...(sql.match(new RegExp(`${column} IN \\(([^)]*)\\)`))?.[1] ?? "").matchAll(/'([^']+)'/g)].map((m) => m[1]).sort();
  const defaultOf = (column: string) => sql.match(new RegExp(`${column} TEXT NOT NULL DEFAULT '([^']+)'`))?.[1];

  it("allows exactly the shapes and faces the studio offers", () => {
    expect(listed("agent_shape")).toEqual(SHAPES.map((s) => s.id).sort());
    expect(listed("agent_eyes")).toEqual(EYES.map((e) => e.id).sort());
  });

  it("defaults to DEFAULT_AGENT_LOOK", () => {
    expect(defaultOf("agent_name")).toBe(DEFAULT_AGENT_LOOK.name);
    expect(defaultOf("agent_shape")).toBe(DEFAULT_AGENT_LOOK.shape);
    expect(defaultOf("agent_eyes")).toBe(DEFAULT_AGENT_LOOK.eyes);
    expect(defaultOf("agent_color")).toBe(DEFAULT_AGENT_LOOK.color);
    expect(defaultOf("agent_finish")).toBe(DEFAULT_AGENT_LOOK.finish);
  });
});

describe("avatar data", () => {
  it("has an outline, a plush body and every face for each shape", () => {
    for (const s of SHAPES) {
      expect(SHAPE_PATHS[s.id]).toMatch(/^M.*Z$/);
      expect(PLUSH_FILES[s.id]).toMatch(/^[a-z]+$/);
      for (const e of EYES) {
        const face = FACES[s.id][e.id];
        expect(face).toHaveLength(2);
        for (const eye of face) {
          expect(eye).toHaveLength(8);
          expect(eye[0]).toBeGreaterThan(0);
          expect(eye[1]).toBeGreaterThan(0);
        }
      }
      for (const pose of Object.values(HOVER_FACE)) expect(FACES[s.id][pose!]).toHaveLength(2);
    }
  });

  it("offers twelve faces, three rows of four, and the speech bubble", () => {
    expect(EYE_IDS).toHaveLength(12);
    expect(EYES.map((e) => e.id)).toEqual([...EYE_IDS]);
    expect(SHAPES.map((s) => s.id)).toContain("bubble");
    expect(new Set(SHAPES.map((s) => s.id)).size).toBe(Object.keys(SHAPE_PATHS).length);
  });
});

describe("tint table", () => {
  it("samples bloub's ramp, so the filter paints what the canvas tint painted", () => {
    const ramp = tintRamp("#2F6FED");
    const r = tintTable("#2F6FED").r.split(" ").map(Number);
    expect(r).toHaveLength(33);
    expect(r[0]).toBeCloseTo(ramp[0] / 255, 3);
    expect(r[32]).toBeCloseTo(ramp[255 * 3] / 255, 3);
    // the median grey lands on the chosen color
    const mid = Math.round(0.55 * 255);
    expect(Math.abs(ramp[mid * 3 + 2] - 0xed)).toBeLessThanOrEqual(2);
  });

  it("is shared between avatars of the same color", () => {
    expect(tintTable("#2f6fed")).toBe(tintTable("#2F6FED"));
  });
});
