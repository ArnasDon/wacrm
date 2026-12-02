import { ImageResponse } from "next/og";
// AG LABS: home-screen icon, the official assistant look on white.
import { BrandIcon } from "@/aglabs/components/brand-icon";

export const runtime = "edge";
export const size = { width: 180, height: 180 };
export const contentType = "image/png";

export default function AppleIcon() {
  return new ImageResponse(
    (
      <div
        style={{
          width: "100%",
          height: "100%",
          display: "flex",
          alignItems: "center",
          justifyContent: "center",
          background: "#ffffff",
        }}
      >
        <BrandIcon size={132} eyeScale={1.1} />
      </div>
    ),
    { ...size },
  );
}
