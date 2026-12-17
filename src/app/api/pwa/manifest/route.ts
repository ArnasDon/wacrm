import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { getBrand } from "@/lib/branding/server";
import { getCurrentAccount } from "@/lib/auth/account";

/** Splash screen behind the icon: `--background` of each mode. */
const BACKGROUND = { dark: "#05070b", light: "#fbfcfd" };

/** Id of the deployed build; none in development. */
let build: Promise<string | null> | undefined;
const buildId = () =>
  (build ??= readFile(join(process.cwd(), ".next", "BUILD_ID"), "utf8").then((id) => id.trim(), () => null));

async function currentAccount() {
  const context = await getCurrentAccount().catch(() => null);
  if (!context) return null;
  const { data } = await context.supabase.from("accounts").select("mode").eq("id", context.accountId).maybeSingle();
  return { name: context.account.name, mode: data?.mode === "light" ? "light" as const : "dark" as const };
}

export async function GET() {
  const [brand, account, version] = await Promise.all([getBrand(), currentAccount(), buildId()]);
  const name = brand.isCustom ? brand.title : account?.name || brand.title;
  const color = BACKGROUND[account?.mode ?? "dark"];
  return new Response(JSON.stringify({
    id: "/inbox",
    name,
    short_name: name,
    start_url: "/inbox",
    scope: "/",
    display: "standalone",
    theme_color: color,
    background_color: color,
    icons: [
      ...[192, 512].map((size) => ({
        src: `/api/pwa/icon/${size}`,
        sizes: `${size}x${size}`,
        type: "image/png",
        purpose: "any",
      })),
      { src: "/api/pwa/icon/maskable", sizes: "512x512", type: "image/png", purpose: "maskable" },
    ],
  }), { headers: {
    "Content-Type": "application/manifest+json",
    "Cache-Control": "private, no-store",
    ...(version ? { "X-WACRM-Build": version } : {}),
  } });
}
