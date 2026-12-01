"use client";

// AG LABS: the assistant's avatar. Flat shape + solid color + blinking
// eyes, drawn in SVG (no images, no WebGL). Reads the account's look
// unless one is passed (previews in the studio and onboarding).
import { cn } from "@/lib/utils";
import { useAssistant } from "@/aglabs/assistant/context";
import { shapeDef, type AssistantLook, type EyesId } from "@/aglabs/assistant/look";

export type AvatarState = "idle" | "thinking" | "working" | "done";

interface Props {
  size?: number;
  state?: AvatarState;
  className?: string;
  /** Overrides the account's look, e.g. for previews. */
  look?: Partial<AssistantLook>;
  /** Decorative avatars next to the name skip the accessible label. */
  decorative?: boolean;
}

export function AssistantAvatar({ size = 40, state = "idle", className, look, decorative }: Props) {
  const { profile } = useAssistant();
  const shape = shapeDef(look?.shape ?? profile.shape);
  const color = look?.color ?? profile.color;
  const eyes = look?.eyes ?? profile.eyes;
  const name = look?.name ?? profile.name;
  return (
    <svg
      viewBox="0 0 100 100"
      width={size}
      height={size}
      role={decorative ? undefined : "img"}
      aria-hidden={decorative ? true : undefined}
      aria-label={decorative ? undefined : name}
      className={cn("aglabs-avatar shrink-0 overflow-visible", `aglabs-avatar--${state}`, className)}
    >
      <path d={shape.d} fill={color} />
      <g className="aglabs-avatar__eyes">
        <Eye kind={eyes} x={50 - shape.eyeDx} y={shape.eyeY} />
        <Eye kind={eyes} x={50 + shape.eyeDx} y={shape.eyeY} />
      </g>
    </svg>
  );
}

function Eye({ kind, x, y }: { kind: EyesId; x: number; y: number }) {
  switch (kind) {
    case "round":
      return <circle cx={x} cy={y} r={6} fill="#fff" />;
    case "wide":
      return (
        <>
          <circle cx={x} cy={y} r={8.5} fill="#fff" />
          <circle cx={x + 1} cy={y + 1} r={4} fill="#1F2937" />
        </>
      );
    case "happy":
      return (
        <path
          d={`M${x - 7} ${y + 3}Q${x} ${y - 8} ${x + 7} ${y + 3}`}
          fill="none"
          stroke="#fff"
          strokeWidth={5.5}
          strokeLinecap="round"
        />
      );
    case "sleepy":
      return <rect x={x - 7} y={y - 2.5} width={14} height={5} rx={2.5} fill="#fff" />;
    case "oval":
    default:
      return <rect x={x - 4.5} y={y - 11} width={9} height={22} rx={4.5} fill="#fff" />;
  }
}
