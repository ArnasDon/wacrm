import { ImageResponse } from "next/og";
// AG LABS: the favicon is the official assistant look (src/aglabs/brand.ts).
import { BrandIcon } from "@/aglabs/components/brand-icon";

// Next.js renders this at build time and auto-injects <link rel="icon">
// into <head>. It takes precedence over src/app/favicon.ico.

export const runtime = "edge";
export const size = { width: 32, height: 32 };
export const contentType = "image/png";

export default function Icon() {
  return new ImageResponse(
    (
      <div style={{ width: "100%", height: "100%", display: "flex", alignItems: "center", justifyContent: "center" }}>
        <BrandIcon size={32} />
      </div>
    ),
    { ...size },
  );
}
