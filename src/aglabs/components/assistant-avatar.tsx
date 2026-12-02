"use client";

// AG LABS: the assistant's avatar, OpenBot style (geometry and plush from
// bloub, see src/aglabs/assistant/plush.ts). Plano is the outline in a
// solid color with the eyes cut out. Pelúcia is a grey felt body tinted by
// an SVG filter, with felt eye pads; it shows once its images are decoded,
// so it never flashes the flat outline first.
// Still by default. On hover, after a beat, the eyes ease into the face's
// hover pose (or blink when it has none); they also move while the
// assistant thinks or works. Reads the account's look unless one is passed.
import { memo, useEffect, useId, useSyncExternalStore, type CSSProperties, type ReactNode } from "react";
import { cn } from "@/lib/utils";
import { useAssistant } from "@/aglabs/assistant/context";
import { FACES, HOVER_FACE, PLUSH_FILES, SHAPE_PATHS, type Eye } from "@/aglabs/assistant/avatar-data";
import { DEFAULT_AGENT_LOOK, normalizeLook, type AssistantLook } from "@/aglabs/assistant/look";
import { bodyUrl, loadPlush, padPieces, padUrl, plushStatus, subscribePlush, tintTable } from "@/aglabs/assistant/plush";

export const AVATAR_HERO_SIZE = 88;

export type AvatarState = "idle" | "thinking" | "working" | "done";

interface Props {
  /** Pixel size; also tunes the eyes, which grow a little on small avatars. */
  size?: number;
  /** Fill the parent instead of a fixed size (tiles). `size` still tunes the eyes. */
  fill?: boolean;
  state?: AvatarState;
  className?: string;
  /** Overrides the account's look, e.g. for previews. */
  look?: Partial<AssistantLook>;
  /** Decorative avatars next to the name skip the accessible label. */
  decorative?: boolean;
}

/** The body reaches ~115 units from the centre, its fringe a little more. */
const VIEW = 126;
/** Plush photos are framed on bloub's 316-unit viewBox. */
const PHOTO = 158;

export function AssistantAvatar({ look, ...rest }: Props) {
  const { profile } = useAssistant();
  const v = normalizeLook({ ...profile, ...look });
  return <AvatarArt name={v.name} shape={v.shape} eyes={v.eyes} color={v.color} finish={v.finish} {...rest} />;
}

/** The customer-service agent's avatar: its own look (migration 9012). */
export function AgentAvatar({ look, ...rest }: Props) {
  const { profile } = useAssistant();
  const v = normalizeLook({ ...profile.agent, ...look }, DEFAULT_AGENT_LOOK);
  return <AvatarArt name={v.name} shape={v.shape} eyes={v.eyes} color={v.color} finish={v.finish} {...rest} />;
}

// Primitive props so memo holds while parents re-render with fresh objects.
const AvatarArt = memo(function AvatarArt({
  name,
  shape,
  eyes,
  color,
  finish,
  size = 40,
  fill,
  state = "idle",
  className,
  decorative,
}: Omit<Props, "look"> & AssistantLook) {
  const uid = useId().replace(/[^a-zA-Z0-9_-]/g, "");
  const file = PLUSH_FILES[shape];
  const plush = usePlushStatus(finish === "plush" ? file : null);
  const face = FACES[shape][eyes];
  const hoverKey = HOVER_FACE[eyes];
  const hover = hoverKey ? FACES[shape][hoverKey] : null;
  // bloub grows the face on small avatars so the eyes stay readable.
  const k = size <= 40 ? 1.3 : size <= 64 ? 1.12 : 1;

  const eyesOf = (draw: (eye: Eye) => ReactNode) =>
    face.map((eye, i) => (
      <EyeSpot key={i} eye={eye} hover={hover?.[i] ?? null} k={k}>
        {draw(eye)}
      </EyeSpot>
    ));

  return (
    <svg
      viewBox={`${-VIEW} ${-VIEW} ${VIEW * 2} ${VIEW * 2}`}
      width={fill ? "100%" : size}
      height={fill ? "100%" : size}
      // Inline size: buttons shrink unsized svgs to 16px via a class rule.
      style={{ width: fill ? "100%" : size, height: fill ? "100%" : size }}
      role={decorative ? undefined : "img"}
      aria-hidden={decorative ? true : undefined}
      aria-label={decorative ? undefined : name}
      className={cn(
        "aglabs-avatar shrink-0 overflow-visible",
        `aglabs-avatar--${state}`,
        hover && "aglabs-avatar--pose",
        className
      )}
    >
      {finish === "plush" && plush !== "failed" ? (
        plush === "ready" && (
          <>
            <defs>
              <Tint id={`tint-${uid}`} color={color} />
            </defs>
            <image
              href={bodyUrl(file)}
              x={-PHOTO}
              y={-PHOTO}
              width={PHOTO * 2}
              height={PHOTO * 2}
              filter={`url(#tint-${uid})`}
            />
            {eyesOf((eye) => (
              <Pad eye={eye} />
            ))}
          </>
        )
      ) : (
        <>
          <defs>
            <mask id={`eyes-${uid}`} maskUnits="userSpaceOnUse" x={-PHOTO} y={-PHOTO} width={PHOTO * 2} height={PHOTO * 2}>
              <rect x={-PHOTO} y={-PHOTO} width={PHOTO * 2} height={PHOTO * 2} fill="#fff" />
              {eyesOf((eye) => (
                <Capsule eye={eye} />
              ))}
            </mask>
          </defs>
          <path d={SHAPE_PATHS[shape]} fill={color} mask={`url(#eyes-${uid})`} />
        </>
      )}
    </svg>
  );
});

/** bloub's tint ramp as a transfer table: the grey body takes `color`. */
function Tint({ id, color }: { id: string; color: string }) {
  const t = tintTable(color);
  return (
    <filter id={id} x="0" y="0" width="1" height="1" colorInterpolationFilters="sRGB">
      <feComponentTransfer>
        <feFuncR type="table" tableValues={t.r} />
        <feFuncG type="table" tableValues={t.g} />
        <feFuncB type="table" tableValues={t.b} />
      </feComponentTransfer>
    </filter>
  );
}

/**
 * Places an eye. The outer group places it and the inner one turns it;
 * both ease to the hover pose (aglabs.css). The middle group blinks, as a
 * vertical squash around the eye's centre.
 */
function EyeSpot({ eye, hover, k, children }: { eye: Eye; hover: Eye | null; k: number; children: ReactNode }) {
  const [w, h, a, b, c, d, e, f] = eye;
  const place = (x: number, y: number) => `translate(${x}px, ${y}px)${k === 1 ? "" : ` scale(${k})`}`;
  const turn = (m: number[], sx = 1, sy = 1) => `matrix(${m[0] * sx}, ${m[1] * sx}, ${m[2] * sy}, ${m[3] * sy}, 0, 0)`;
  const at = { "--rest": place(e, f), ...(hover && { "--hover": place(hover[6], hover[7]) }) } as CSSProperties;
  const spin = {
    "--rest": turn([a, b, c, d]),
    ...(hover && { "--hover": turn(hover.slice(2, 6), hover[0] / w, hover[1] / h) }),
  } as CSSProperties;
  return (
    <g className="aglabs-avatar__pose" style={at}>
      <g className="aglabs-avatar__eye">
        <g className="aglabs-avatar__pose" style={spin}>
          {children}
        </g>
      </g>
    </g>
  );
}

function Capsule({ eye }: { eye: Eye }) {
  const [w, h] = eye;
  return <rect x={-w / 2} y={-h / 2} width={w} height={h} rx={Math.min(w, h) / 2} fill="#000" />;
}

/** The felt pad in slices; slices add up (plus-lighter) so no seam shows. */
function Pad({ eye }: { eye: Eye }) {
  const pieces = padPieces(eye[0], eye[1]);
  const joined = pieces.length > 1;
  return (
    <g style={joined ? { isolation: "isolate" } : undefined}>
      {pieces.map((p, i) => (
        <svg
          key={i}
          x={p.x}
          y={p.y}
          width={p.w}
          height={p.h}
          viewBox={p.viewBox}
          preserveAspectRatio="none"
          style={joined ? { mixBlendMode: "plus-lighter" } : undefined}
        >
          <image href={padUrl(p.src)} width="1" height="1" preserveAspectRatio="none" />
        </svg>
      ))}
    </g>
  );
}

/** Keep the first paint stable and use the flat artwork if a WebP fails. */
function usePlushStatus(file: string | null) {
  const status = useSyncExternalStore(
    subscribePlush,
    () => file ? plushStatus(file) : "loading",
    () => "loading" as const
  );
  useEffect(() => {
    if (file && plushStatus(file) !== "ready") void loadPlush(file).catch(() => undefined);
  }, [file]);
  return status;
}
