// AG LABS: the "tom CRM" logo (src/aglabs/brand.ts). Plain SVG paths, so it
// is crisp at any size with no font or image to load. The letters take the
// text color; the speech bubble keeps the logo's indigo (brand.css).
import { cn } from "@/lib/utils";
import { BRAND_NAME, LOGO, LOGO_ACCENT } from "@/aglabs/brand";

const [, , W, H] = LOGO.viewBox.split(" ").map(Number);

export function Wordmark({ className, height = 24 }: { className?: string; height?: number }) {
  return (
    <svg
      viewBox={LOGO.viewBox}
      height={height}
      width={Math.round((height * W) / H)}
      role="img"
      aria-label={BRAND_NAME}
      className={cn("shrink-0 text-foreground", className)}
    >
      <path d={LOGO.letters} fill="currentColor" fillRule="evenodd" />
      <path d={LOGO.bubble} fillRule="evenodd" style={{ fill: `var(--aglabs-logo-accent, ${LOGO_ACCENT.light})` }} />
    </svg>
  );
}
