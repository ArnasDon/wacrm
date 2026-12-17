/* eslint-disable @next/next/no-img-element */
import { ImageResponse } from "next/og";
import { getBrand } from "@/lib/branding/server";
import { BRAND_BUCKET, parseBrandAssetPath } from "@/lib/branding/brand";
import { createClient } from "@/lib/supabase/server";

export async function GET(_request: Request, { params }: { params: Promise<{ size: string }> }) {
  const { size } = await params;
  if (!["180", "192", "512", "maskable"].includes(size)) return new Response(null, { status: 404 });
  const dimension = size === "maskable" ? 512 : Number(size);
  // The system cuts a maskable icon to its own shape: only a centred circle
  // of 80 % is sure to be seen, and a square fits in it at 56 %.
  const logoScale = size === "maskable" ? 0.56 : 0.75;
  const brand = await getBrand();
  const assetPath = parseBrandAssetPath(brand.logoUrl);
  let logo: string | null = null;
  if (assetPath) {
    const db = await createClient();
    const { data } = await db.storage.from(BRAND_BUCKET).download(assetPath);
    if (data && ["image/png", "image/jpeg", "image/webp"].includes(data.type)) {
      const { default: sharp } = await import("sharp");
      const image = await sharp(Buffer.from(await data.arrayBuffer()), { limitInputPixels: 20_000_000 })
        .resize(dimension, dimension, { fit: "inside" }).png().toBuffer().catch(() => null);
      if (image) logo = `data:image/png;base64,${image.toString("base64")}`;
    }
  }
  return new ImageResponse(
    <div style={{ width: "100%", height: "100%", display: "flex", alignItems: "center", justifyContent: "center", background: logo ? "#ffffff" : "#7441d0" }}>
      {logo ? <img src={logo} alt="" width={dimension * logoScale} height={dimension * logoScale} style={{ objectFit: "contain" }} /> : (
        <svg width={dimension * 0.56} height={dimension * 0.56} viewBox="0 0 24 24" fill="none" stroke="#fff" strokeWidth="2" strokeLinejoin="round">
          <path d="M21 15a2 2 0 0 1-2 2H7l-4 4V5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2z" />
        </svg>
      )}
    </div>,
    { width: dimension, height: dimension, headers: { "Cache-Control": "private, no-store" } },
  );
}
