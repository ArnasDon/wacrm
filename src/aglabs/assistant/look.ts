// AG LABS: the assistant's look (#35). Shapes and faces come from bloub
// (avatar-data.ts), the same geometry OpenBot uses, plus open-bot-avatar's
// speech bubble: Plano draws the outline in a solid color, Pelúcia lays a
// tinted felt body over it. Values match the CHECKs in migration 9010 (and
// 9012 for the customer-service agent); defaults in 9011 and 9012.
import { EYE_IDS, SHAPE_PATHS, type EyesId, type ShapeId } from "./avatar-data";

export type { EyesId, ShapeId };

/** Pelúcia (felt body and eye pads) or Plano (solid color). */
export type FinishId = "plush" | "flat";

export interface AssistantLook {
  name: string;
  shape: ShapeId;
  eyes: EyesId;
  color: string;
  finish: FinishId;
}

/** The official look: the speech bubble in indigo (migration 9011). */
export const DEFAULT_LOOK: AssistantLook = {
  name: "Tom",
  shape: "bubble",
  eyes: "oval",
  color: "#6366F1",
  finish: "plush",
};

/** The customer-service agent's default look (migration 9012): a second
 *  character, told apart from the assistant at a glance. */
export const DEFAULT_AGENT_LOOK: AssistantLook = {
  name: "Atendimento",
  shape: "squircle",
  eyes: "round",
  color: "#10B981",
  finish: "plush",
};

export const FINISHES: { id: FinishId; label: string }[] = [
  { id: "plush", label: "Pelúcia" },
  { id: "flat", label: "Plano" },
];

export const NAME_MAX = 24;

export const COLORS: { value: string; label: string }[] = [
  { value: "#EF4444", label: "Vermelho" },
  { value: "#F97316", label: "Laranja" },
  { value: "#F59E0B", label: "Âmbar" },
  { value: "#84CC16", label: "Lima" },
  { value: "#10B981", label: "Verde" },
  { value: "#14B8A6", label: "Turquesa" },
  { value: "#06B6D4", label: "Ciano" },
  { value: "#2F6FED", label: "Azul" },
  { value: "#3730A3", label: "Marinho" },
  { value: "#6366F1", label: "Índigo" },
  { value: "#8B5CF6", label: "Violeta" },
  { value: "#EC4899", label: "Rosa" },
  { value: "#9F1239", label: "Vinho" },
  { value: "#8D6E63", label: "Marrom" },
  { value: "#D6B98C", label: "Bege" },
  { value: "#9CA3AF", label: "Cinza" },
];

export const SHAPES: { id: ShapeId; label: string }[] = [
  { id: "bubble", label: "Balão" },
  { id: "squircle", label: "Quadrado" },
  { id: "circle", label: "Círculo" },
  { id: "pebble", label: "Seixo" },
  { id: "capsule", label: "Cápsula" },
  { id: "triangle", label: "Triângulo" },
  { id: "hexagon", label: "Hexágono" },
  { id: "cloud", label: "Nuvem" },
  { id: "square", label: "Bloco" },
  { id: "diamond", label: "Losango" },
  { id: "pentagon", label: "Pentágono" },
  { id: "ghost", label: "Fantasma" },
  { id: "jellyfish", label: "Água-viva" },
  { id: "octopus", label: "Polvo" },
];

const EYE_LABELS: Record<EyesId, string> = {
  oval: "Atento",
  round: "Surpreso",
  wide: "Animado",
  happy: "Feliz",
  laugh: "Rindo",
  sad: "Triste",
  suspicious: "Desconfiado",
  confused: "Confuso",
  curious: "Curioso",
  shy: "Tímido",
  bored: "Entediado",
  sleepy: "Sonolento",
};

/** Faces no longer offered, now the hover pose of their twin (migration 9010). */
const RETIRED_EYES: Record<string, EyesId> = { neutral: "oval", proud: "happy", angry: "laugh", scared: "wide" };

export const EYES: { id: EyesId; label: string }[] = EYE_IDS.map((id) => ({ id, label: EYE_LABELS[id] }));

const isShape = (v: unknown): v is ShapeId => typeof v === "string" && Object.hasOwn(SHAPE_PATHS, v);
const isEyes = (v: unknown): v is EyesId => typeof v === "string" && (EYE_IDS as readonly string[]).includes(v);

/** A look read from the database or a form, with anything invalid reset
 *  to `defaults` (the assistant's, unless told otherwise). */
export function normalizeLook(
  raw: Partial<Record<keyof AssistantLook, unknown>> | null | undefined,
  defaults: AssistantLook = DEFAULT_LOOK
): AssistantLook {
  const name = typeof raw?.name === "string" ? raw.name.trim().slice(0, NAME_MAX) : "";
  const color = typeof raw?.color === "string" && /^#[0-9a-f]{6}$/i.test(raw.color) ? raw.color : defaults.color;
  return {
    name: name || defaults.name,
    shape: isShape(raw?.shape) ? raw.shape : defaults.shape,
    eyes: isEyes(raw?.eyes)
      ? raw.eyes
      : typeof raw?.eyes === "string" && Object.hasOwn(RETIRED_EYES, raw.eyes)
        ? RETIRED_EYES[raw.eyes]
        : defaults.eyes,
    color,
    finish: raw?.finish === "flat" ? "flat" : raw?.finish === "plush" ? "plush" : defaults.finish,
  };
}
