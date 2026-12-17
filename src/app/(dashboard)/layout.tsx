import type { Metadata, Viewport } from "next";
import { preconnect } from "react-dom";
import { DashboardShell } from "./dashboard-shell";
import { RouteMessages } from "@/components/layout/route-messages";
import { SECTIONS, SECTIONS_WITHOUT_LAYOUT, SHELL_MESSAGES } from "@/components/layout/sections";
import { buildBrandMetadata } from "@/lib/branding/brand";
import { getBrand } from "@/lib/branding/server";
import { createClient } from "@/lib/supabase/server";

// Chromium can resize the layout for the keyboard; VisualViewport handles
// browsers that keep the layout viewport unchanged (including iOS Safari).
export const viewport: Viewport = {
  interactiveWidget: "resizes-content",
  viewportFit: "cover",
};

// Server layout that declares "do not index" metadata for the authed
// app, and brands the browser tab for the signed-in account.
//
// The robots block is belt-and-suspenders: robots.ts already disallows
// these paths at the crawler level and the proxy redirects
// unauthenticated visitors — but it is SEO-critical if a URL ever
// leaks via a link shared externally.
//
// The branding half puts the account's own name in the <title> and its
// logo in the favicon, so a customer using a white-labelled deployment
// never sees "wacrm" in their tab. It is resolved here rather than in
// a client effect so the first paint of the <head> is already correct
// — no flash of the generic mark.
//
// Two things this depends on, both easy to break:
//   - `title.absolute`, not `title.default`. See buildBrandMetadata.
//   - The `private, no-store` rule in next.config.ts. This response now
//     varies per account, so it must never enter a shared cache.
/** The name the installed app gets, the same one its manifest uses (MOB-010). */
async function accountName(): Promise<string | null> {
  try {
    // RLS returns only the caller's account; see getBrand.
    const { data } = await (await createClient()).from("accounts").select("name").limit(2);
    return data?.length === 1 ? data[0].name : null;
  } catch {
    return null;
  }
}

export async function generateMetadata(): Promise<Metadata> {
  // Never throws — falls back to the generic brand on any failure.
  const brand = await getBrand();
  const appName = brand.isCustom ? brand.title : (await accountName()) || brand.title;

  return {
    ...buildBrandMetadata(brand),
    manifest: "/api/pwa/manifest",
    appleWebApp: { capable: true, title: appName, statusBarStyle: "default" },
    icons: { ...buildBrandMetadata(brand).icons, apple: "/api/pwa/icon/180" },
    robots: {
      index: false,
      follow: false,
      nocache: true,
      googleBot: {
        index: false,
        follow: false,
        noimageindex: true,
      },
    },
  };
}

const APP_MESSAGES = [
  ...SHELL_MESSAGES,
  ...SECTIONS_WITHOUT_LAYOUT.flatMap((id) => SECTIONS[id].messages),
];

export default function DashboardLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  // The first requests go to Supabase as soon as the JavaScript runs: open the
  // connection while it downloads (PERF-004).
  const supabase = process.env.NEXT_PUBLIC_SUPABASE_URL;
  if (supabase) preconnect(supabase, { crossOrigin: "anonymous" });

  return (
    <RouteMessages paths={APP_MESSAGES}>
      <DashboardShell>{children}</DashboardShell>
    </RouteMessages>
  );
}
