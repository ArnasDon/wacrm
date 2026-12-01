// AG LABS: the assistant's avatar. Flat shape + solid color + blinking
// eyes, drawn in SVG (no images, no WebGL). Shapes and the plush finish
// come in #35; this is the base every screen uses.
import { cn } from "@/lib/utils";

export type AvatarState = "idle" | "thinking" | "working" | "done";

export const ASSISTANT_DEFAULTS = {
  name: "Tom",
  color: "#2F6FED",
};

interface Props {
  size?: number;
  color?: string;
  state?: AvatarState;
  className?: string;
  title?: string;
}

export function AssistantAvatar({
  size = 40,
  color = ASSISTANT_DEFAULTS.color,
  state = "idle",
  className,
  title = ASSISTANT_DEFAULTS.name,
}: Props) {
  return (
    <svg
      viewBox="0 0 100 100"
      width={size}
      height={size}
      role="img"
      aria-label={title}
      className={cn("aglabs-avatar shrink-0", `aglabs-avatar--${state}`, className)}
    >
      <rect x="8" y="8" width="84" height="84" rx="30" fill={color} />
      <g className="aglabs-avatar__eyes" fill="#fff">
        <rect x="34" y="36" width="9" height="22" rx="4.5" />
        <rect x="57" y="36" width="9" height="22" rx="4.5" />
      </g>
    </svg>
  );
}
