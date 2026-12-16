import { getBrand } from "@/lib/branding/server";
import { getCurrentAccount } from "@/lib/auth/account";

export async function GET() {
  const [brand, context] = await Promise.all([getBrand(), getCurrentAccount().catch(() => null)]);
  const name = brand.isCustom ? brand.title : context?.account.name || brand.title;
  return new Response(JSON.stringify({
    id: "/inbox",
    name,
    short_name: name,
    start_url: "/inbox",
    scope: "/",
    display: "standalone",
    theme_color: "#ffffff",
    background_color: "#ffffff",
    icons: [192, 512].map((size) => ({
      src: `/api/pwa/icon/${size}`,
      sizes: `${size}x${size}`,
      type: "image/png",
      purpose: "any",
    })),
  }), { headers: { "Content-Type": "application/manifest+json", "Cache-Control": "private, no-store" } });
}
