// AG LABS: the assistant's look (#35). Shapes are plain SVG paths in a
// 100x100 box, so the avatar costs nothing to render and needs no
// images or WebGL. Values match the CHECKs in migration 9003.

export type ShapeId =
  | "squircle"
  | "circle"
  | "capsule"
  | "hexagon"
  | "triangle"
  | "diamond"
  | "pentagon"
  | "star"
  | "drop"
  | "cloud"
  | "ghost";

export type EyesId = "oval" | "round" | "happy" | "sleepy" | "wide";

export interface AssistantLook {
  name: string;
  shape: ShapeId;
  eyes: EyesId;
  color: string;
}

export const DEFAULT_LOOK: AssistantLook = {
  name: "Tom",
  shape: "squircle",
  eyes: "oval",
  color: "#2F6FED",
};

export const NAME_MAX = 24;

export const COLORS: { value: string; label: string }[] = [
  { value: "#2F6FED", label: "Azul" },
  { value: "#06B6D4", label: "Ciano" },
  { value: "#14B8A6", label: "Turquesa" },
  { value: "#10B981", label: "Verde" },
  { value: "#84CC16", label: "Lima" },
  { value: "#F59E0B", label: "Âmbar" },
  { value: "#F97316", label: "Laranja" },
  { value: "#EF4444", label: "Vermelho" },
  { value: "#EC4899", label: "Rosa" },
  { value: "#8B5CF6", label: "Violeta" },
  { value: "#6366F1", label: "Índigo" },
  { value: "#8D6E63", label: "Marrom" },
  { value: "#64748B", label: "Grafite" },
];

type Point = [number, number];

/** A polygon with rounded corners, as an SVG path. */
export function roundedPolygon(points: Point[], radius: number): string {
  const n = points.length;
  const parts: string[] = [];
  for (let i = 0; i < n; i++) {
    const prev = points[(i - 1 + n) % n];
    const cur = points[i];
    const next = points[(i + 1) % n];
    const toward = (from: Point, to: Point): Point => {
      const dx = to[0] - from[0];
      const dy = to[1] - from[1];
      const len = Math.hypot(dx, dy) || 1;
      const r = Math.min(radius, len / 2);
      return [from[0] + (dx / len) * r, from[1] + (dy / len) * r];
    };
    const a = toward(cur, prev);
    const b = toward(cur, next);
    parts.push(
      `${i === 0 ? "M" : "L"}${f(a[0])} ${f(a[1])}Q${f(cur[0])} ${f(cur[1])} ${f(b[0])} ${f(b[1])}`
    );
  }
  return parts.join("") + "Z";
}

function f(n: number): string {
  return (Math.round(n * 100) / 100).toString();
}

function regular(sides: number, r: number, cx = 50, cy = 50, rotate = -90): Point[] {
  return Array.from({ length: sides }, (_, i) => {
    const a = ((rotate + (360 / sides) * i) * Math.PI) / 180;
    return [cx + r * Math.cos(a), cy + r * Math.sin(a)] as Point;
  });
}

function star(tips: number, outer: number, inner: number): Point[] {
  return Array.from({ length: tips * 2 }, (_, i) => {
    const r = i % 2 === 0 ? outer : inner;
    const a = ((-90 + (180 / tips) * i) * Math.PI) / 180;
    return [50 + r * Math.cos(a), 52 + r * Math.sin(a)] as Point;
  });
}

function circle(cx: number, cy: number, r: number): string {
  return `M${cx - r} ${cy}a${r} ${r} 0 1 0 ${r * 2} 0a${r} ${r} 0 1 0 ${-r * 2} 0Z`;
}

function roundedRect(x: number, y: number, w: number, h: number, r: number): string {
  return `M${x + r} ${y}H${x + w - r}A${r} ${r} 0 0 1 ${x + w} ${y + r}V${y + h - r}A${r} ${r} 0 0 1 ${x + w - r} ${y + h}H${x + r}A${r} ${r} 0 0 1 ${x} ${y + h - r}V${y + r}A${r} ${r} 0 0 1 ${x + r} ${y}Z`;
}

export interface ShapeDef {
  id: ShapeId;
  label: string;
  d: string;
  /** Vertical center of the eyes. */
  eyeY: number;
  /** Horizontal distance from the center to each eye. */
  eyeDx: number;
}

export const SHAPES: ShapeDef[] = [
  { id: "squircle", label: "Quadrado", d: roundedRect(8, 8, 84, 84, 30), eyeY: 47, eyeDx: 12 },
  { id: "circle", label: "Círculo", d: circle(50, 50, 43), eyeY: 47, eyeDx: 12 },
  { id: "capsule", label: "Cápsula", d: roundedRect(4, 22, 92, 56, 28), eyeY: 50, eyeDx: 13 },
  { id: "hexagon", label: "Hexágono", d: roundedPolygon(regular(6, 46), 12), eyeY: 48, eyeDx: 12 },
  { id: "pentagon", label: "Pentágono", d: roundedPolygon(regular(5, 47, 50, 54), 12), eyeY: 54, eyeDx: 12 },
  { id: "diamond", label: "Losango", d: roundedPolygon(regular(4, 46), 14), eyeY: 50, eyeDx: 11 },
  {
    id: "triangle",
    label: "Triângulo",
    d: roundedPolygon([[50, 8], [94, 88], [6, 88]], 16),
    eyeY: 64,
    eyeDx: 11,
  },
  { id: "star", label: "Estrela", d: roundedPolygon(star(5, 48, 34), 9), eyeY: 52, eyeDx: 11 },
  {
    id: "drop",
    label: "Gota",
    d: "M50 6C58 20 86 42 86 60A36 36 0 0 1 14 60C14 42 42 20 50 6Z",
    eyeY: 62,
    eyeDx: 12,
  },
  {
    id: "cloud",
    label: "Nuvem",
    d: [circle(30, 58, 22), circle(52, 42, 28), circle(72, 58, 22), roundedRect(12, 52, 76, 30, 15)].join(""),
    eyeY: 56,
    eyeDx: 12,
  },
  {
    id: "ghost",
    label: "Fantasma",
    d: "M14 50A36 36 0 0 1 86 50V86Q80 80 74 86Q68 92 62 86Q56 80 50 86Q44 92 38 86Q32 80 26 86Q20 92 14 86Z",
    eyeY: 48,
    eyeDx: 12,
  },
];

export const EYES: { id: EyesId; label: string }[] = [
  { id: "oval", label: "Ovais" },
  { id: "round", label: "Redondos" },
  { id: "wide", label: "Atentos" },
  { id: "happy", label: "Felizes" },
  { id: "sleepy", label: "Tranquilos" },
];

const SHAPE_IDS = new Set<string>(SHAPES.map((s) => s.id));
const EYES_IDS = new Set<string>(EYES.map((e) => e.id));

export function shapeDef(id: string): ShapeDef {
  return SHAPES.find((s) => s.id === id) ?? SHAPES[0];
}

/** A look read from the database or a form, with anything invalid reset. */
export function normalizeLook(raw: Partial<Record<keyof AssistantLook, unknown>> | null | undefined): AssistantLook {
  const name = typeof raw?.name === "string" ? raw.name.trim().slice(0, NAME_MAX) : "";
  const color = typeof raw?.color === "string" && /^#[0-9a-f]{6}$/i.test(raw.color) ? raw.color : DEFAULT_LOOK.color;
  return {
    name: name || DEFAULT_LOOK.name,
    shape: typeof raw?.shape === "string" && SHAPE_IDS.has(raw.shape) ? (raw.shape as ShapeId) : DEFAULT_LOOK.shape,
    eyes: typeof raw?.eyes === "string" && EYES_IDS.has(raw.eyes) ? (raw.eyes as EyesId) : DEFAULT_LOOK.eyes,
    color,
  };
}
