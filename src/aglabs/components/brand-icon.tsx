// AG LABS: the app icon, the official look drawn flat (the speech bubble
// in indigo with the "Atento" eyes). Plain SVG with no hooks, so the
// favicon routes (src/app/icon.tsx, apple-icon.tsx) can render it with
// next/og; plush fur would only blur at 16-32 px.
import { FACES, SHAPE_PATHS } from "@/aglabs/assistant/avatar-data";
import { BRAND_ACCENT } from "@/aglabs/brand";

export function BrandIcon({ size, eyeScale = 1.3 }: { size: number; eyeScale?: number }) {
  return (
    <svg width={size} height={size} viewBox="-100 -96 200 200" xmlns="http://www.w3.org/2000/svg">
      <path d={SHAPE_PATHS.bubble} fill={BRAND_ACCENT} />
      {FACES.bubble.oval.map(([w, h, a, b, c, d, e, f], i) => (
        <rect
          key={i}
          x={-w / 2}
          y={-h / 2}
          width={w}
          height={h}
          rx={Math.min(w, h) / 2}
          fill="#ffffff"
          transform={`translate(${e} ${f}) scale(${eyeScale}) matrix(${a} ${b} ${c} ${d} 0 0)`}
        />
      ))}
    </svg>
  );
}
